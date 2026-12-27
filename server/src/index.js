import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';
import { execute, initDb, queryAll, queryOne } from './db.js';
import { initPush } from './push.js';
import { createAuthRouter, verifyToken } from './auth.js';
import { createAdminRouter } from './invites.js';
import { createRoomsRouter } from './rooms.js';
import { createCallsRouter, removeParticipantFromCall, removeUserFromAllCalls } from './calls.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);

async function main() {
  await initDb();
  initPush();

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false
    })
  );

  const allowedOrigin = process.env.APP_ORIGIN || true;
  app.use(cors({ origin: allowedOrigin, credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'محاولات كثيرة جداً، يرجى الانتظار قليلاً ثم المحاولة مجدداً' }
  });

  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: allowedOrigin, credentials: true },
    maxHttpBufferSize: 2e6
  });

  // Track online socket counts per userId
  const onlineUsers = new Map();

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('AUTH_REQUIRED'));
      const payload = verifyToken(token);
      const user = await queryOne('SELECT id, username, display_name, disabled FROM users WHERE id = $1', [payload.sub]);
      if (!user || user.disabled) return next(new Error('ACCOUNT_DISABLED'));
      socket.user = user;
      next();
    } catch {
      next(new Error('INVALID_TOKEN'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.user.id;
    socket.join(`user:${userId}`);

    const count = (onlineUsers.get(userId) || 0) + 1;
    onlineUsers.set(userId, count);
    if (count === 1) {
      io.emit('presence:update', { userId, online: true });
    }

    // Join all rooms the user belongs to
    const memberships = await queryAll('SELECT room_id FROM room_members WHERE user_id = $1', [userId]);
    for (const m of memberships) {
      socket.join(`room:${m.room_id}`);
    }

    socket.on('room:join', async ({ roomId }) => {
      const member = await queryOne(
        'SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2',
        [roomId, userId]
      );
      if (member) socket.join(`room:${roomId}`);
    });

    socket.on('typing:start', ({ roomId }) => {
      socket.to(`room:${roomId}`).emit('typing:update', {
        roomId,
        userId,
        displayName: socket.user.display_name,
        typing: true
      });
    });

    socket.on('typing:stop', ({ roomId }) => {
      socket.to(`room:${roomId}`).emit('typing:update', {
        roomId,
        userId,
        displayName: socket.user.display_name,
        typing: false
      });
    });

    // Local P2P WebRTC signaling fallback (used when LiveKit is not configured)
    socket.on('webrtc:join', ({ roomId }) => {
      socket.join(`call:${roomId}`);
      socket.to(`call:${roomId}`).emit('webrtc:peer_joined', {
        roomId,
        userId,
        displayName: socket.user.display_name
      });
    });

    socket.on('webrtc:leave', ({ roomId }) => {
      socket.leave(`call:${roomId}`);
      socket.to(`call:${roomId}`).emit('webrtc:peer_left', { roomId, userId });
    });

    socket.on('webrtc:signal', ({ roomId, targetUserId, data }) => {
      io.to(`user:${targetUserId}`).emit('webrtc:signal', {
        roomId,
        fromUserId: userId,
        fromDisplayName: socket.user.display_name,
        data
      });
    });

    socket.on('call:decline', ({ roomId }) => {
      socket.to(`room:${roomId}`).emit('call:declined', {
        roomId,
        userId,
        displayName: socket.user.display_name
      });
      removeParticipantFromCall(io, roomId, userId, socket.user.display_name);
    });

    socket.on('disconnect', async () => {
      const remaining = (onlineUsers.get(userId) || 1) - 1;
      if (remaining <= 0) {
        onlineUsers.delete(userId);
        const now = new Date().toISOString();
        await execute('UPDATE users SET last_seen_at = $1 WHERE id = $2', [now, userId]).catch(() => {});
        io.emit('presence:update', { userId, online: false, lastSeenAt: now });
        removeUserFromAllCalls(io, userId);
      } else {
        onlineUsers.set(userId, remaining);
      }
    });
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'hams-server', timestamp: new Date().toISOString() });
  });

  // API routes
  app.use('/api/auth', authLimiter, createAuthRouter(io));
  app.use('/api/admin', createAdminRouter(io));
  app.use('/api', createRoomsRouter(io, onlineUsers));
  app.use('/api/calls', createCallsRouter(io));

  // Serve built React PWA in production (single container or VPS deployment)
  const clientDist = process.env.CLIENT_DIST_DIR || path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(
      express.static(clientDist, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('.apk')) {
            res.setHeader('Content-Type', 'application/vnd.android.package-archive');
            res.setHeader('Content-Disposition', 'attachment; filename="Hams.apk"');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('sw-push.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          }
        }
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/') || req.path.endsWith('.apk')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  server.listen(PORT, () => {
    console.log(`[Hams] Server running on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  console.error('[Hams] Fatal startup error:', err);
  process.exit(1);
});
