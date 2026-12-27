import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { authMiddleware } from './auth.js';
import { execute, getDataDir, queryAll, queryOne } from './db.js';
import { activeCalls, serializeActiveCall } from './calls.js';
import { removeSubscription, saveSubscription, sendPushToUsers } from './push.js';
import { canViewerSeeTarget, getVisibleUserIdsForViewer } from './visibility.js';

export function createRoomsRouter(io, onlineUsers) {
  const router = express.Router();
  router.use(authMiddleware);

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, path.join(getDataDir(), 'uploads')),
      filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.enc`)
    }),
    limits: { fileSize: 25 * 1024 * 1024 } // 25MB max encrypted blob
  });

  // Directory of active users visible to the current user (public keys & fingerprints for E2EE)
  router.get('/users', async (req, res) => {
    const users = await queryAll(
      `SELECT id, username, display_name, role, public_key, key_fingerprint, avatar_color, last_seen_at, hidden_from_others
       FROM users WHERE disabled = 0 ORDER BY display_name ASC`
    );
    const visibleIds = await getVisibleUserIdsForViewer(req.user, users);
    res.json({
      users: users
        .filter((u) => visibleIds.has(u.id))
        .map((u) => ({
          id: u.id,
          username: u.username,
          displayName: u.display_name,
          role: u.role,
          publicKey: JSON.parse(u.public_key),
          keyFingerprint: u.key_fingerprint,
          avatarColor: u.avatar_color,
          online: onlineUsers.has(u.id),
          lastSeenAt: u.last_seen_at
        }))
    });
  });

  // List user's rooms (DMs + Groups) with member public keys and the user's wrapped room key
  router.get('/rooms', async (req, res) => {
    const memberships = await queryAll(
      `SELECT r.*, rm.role as my_role, rm.wrapped_key, rm.last_read_at
       FROM rooms r
       JOIN room_members rm ON rm.room_id = r.id
       WHERE rm.user_id = $1
       ORDER BY r.updated_at DESC`,
      [req.user.id]
    );

    const rooms = [];
    for (const r of memberships) {
      const members = await queryAll(
        `SELECT u.id, u.username, u.display_name, u.public_key, u.key_fingerprint, u.avatar_color, u.last_seen_at,
                rm.role, rm.wrapped_key IS NOT NULL as has_key
         FROM room_members rm
         JOIN users u ON u.id = rm.user_id
         WHERE rm.room_id = $1`,
        [r.id]
      );

      // Hide DM rooms whose other participant is restricted from this user's visibility
      if (r.type === 'dm' && req.user.role !== 'admin') {
        const other = members.find((m) => m.id !== req.user.id);
        if (other && !(await canViewerSeeTarget(req.user, other.id))) {
          continue;
        }
      }

      const lastMsg = await queryOne(
        `SELECT id, sender_id, msg_type, ciphertext, iv, key_version, created_at
         FROM messages WHERE room_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [r.id]
      );

      rooms.push({
        id: r.id,
        type: r.type,
        name: r.name,
        description: r.description,
        createdBy: r.created_by,
        keyVersion: Number(r.key_version),
        myRole: r.my_role,
        wrappedKey: r.wrapped_key ? JSON.parse(r.wrapped_key) : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        activeCall: serializeActiveCall(activeCalls.get(r.id)),
        lastMessage: lastMsg
          ? {
              id: lastMsg.id,
              senderId: lastMsg.sender_id,
              msgType: lastMsg.msg_type,
              ciphertext: lastMsg.ciphertext,
              iv: lastMsg.iv,
              keyVersion: Number(lastMsg.key_version),
              createdAt: lastMsg.created_at
            }
          : null,
        members: members.map((m) => ({
          id: m.id,
          username: m.username,
          displayName: m.display_name,
          publicKey: JSON.parse(m.public_key),
          keyFingerprint: m.key_fingerprint,
          avatarColor: m.avatar_color,
          role: m.role,
          hasKey: Boolean(m.has_key),
          online: onlineUsers.has(m.id),
          lastSeenAt: m.last_seen_at
        }))
      });
    }

    res.json({ rooms });
  });

  // Create a new E2EE DM or Group (client sends wrapped room keys per member)
  router.post('/rooms', async (req, res) => {
    try {
      const type = req.body.type === 'group' ? 'group' : 'dm';
      const name = type === 'group' ? String(req.body.name || '').trim().slice(0, 60) : null;
      const description = type === 'group' ? String(req.body.description || '').trim().slice(0, 160) : null;
      const wrappedKeys = req.body.wrappedKeys || {}; // { [userId]: { ciphertext, iv, senderPublicKey, keyVersion } }
      const memberIds = Array.from(new Set([req.user.id, ...(req.body.memberIds || [])]));

      if (type === 'dm' && memberIds.length !== 2) {
        return res.status(400).json({ error: 'المحادثة الفردية تتطلب مستخدمين اثنين فقط' });
      }
      if (type === 'group' && (!name || memberIds.length < 2)) {
        return res.status(400).json({ error: 'يرجى إدخال اسم المجموعة واختيار عضو واحد على الأقل' });
      }

      // Enforce visibility permissions
      for (const uid of memberIds) {
        if (uid !== req.user.id && !(await canViewerSeeTarget(req.user, uid))) {
          return res.status(403).json({ error: 'لا تملك صلاحية مراسلة أحد الأشخاص المختارين' });
        }
      }

      // Deduplicate existing DM between the same two users
      if (type === 'dm') {
        const otherId = memberIds.find((id) => id !== req.user.id);
        const existingDm = await queryOne(
          `SELECT r.id FROM rooms r
           JOIN room_members rm1 ON rm1.room_id = r.id AND rm1.user_id = $1
           JOIN room_members rm2 ON rm2.room_id = r.id AND rm2.user_id = $2
           WHERE r.type = 'dm' LIMIT 1`,
          [req.user.id, otherId]
        );
        if (existingDm) {
          return res.json({ roomId: existingDm.id, existing: true });
        }
      }

      const now = new Date().toISOString();
      const roomId = crypto.randomUUID();
      await execute(
        `INSERT INTO rooms (id, type, name, description, created_by, key_version, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 1, $6, $7)`,
        [roomId, type, name, description, req.user.id, now, now]
      );

      for (const uid of memberIds) {
        const wk = wrappedKeys[uid] ? JSON.stringify(wrappedKeys[uid]) : null;
        await execute(
          `INSERT INTO room_members (room_id, user_id, role, wrapped_key, joined_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [roomId, uid, uid === req.user.id ? 'owner' : 'member', wk, now]
        );
      }

      // Notify all members to join socket room & refresh rooms list
      for (const uid of memberIds) {
        io.to(`user:${uid}`).emit('room:created', { roomId });
      }

      res.status(201).json({ roomId, existing: false });
    } catch (err) {
      console.error('[Rooms] Create error:', err);
      res.status(500).json({ error: 'تعذر إنشاء المحادثة' });
    }
  });

  // Add a member to a group (with their E2EE wrapped key)
  router.post('/rooms/:id/members', async (req, res) => {
    const roomId = req.params.id;
    const { userId, wrappedKey } = req.body;
    const room = await queryOne('SELECT * FROM rooms WHERE id = $1 AND type = $2', [roomId, 'group']);
    const me = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, req.user.id]);
    if (!room || !me) {
      return res.status(403).json({ error: 'لا تملك صلاحية تعديل هذه المجموعة' });
    }
    if (userId !== req.user.id && !(await canViewerSeeTarget(req.user, userId))) {
      return res.status(403).json({ error: 'لا تملك صلاحية إضافة هذا الشخص' });
    }

    const exists = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, userId]);
    if (exists) {
      if (wrappedKey) {
        await execute(
          'UPDATE room_members SET wrapped_key = $1 WHERE room_id = $2 AND user_id = $3',
          [JSON.stringify(wrappedKey), roomId, userId]
        );
      }
    } else {
      await execute(
        `INSERT INTO room_members (room_id, user_id, role, wrapped_key, joined_at)
         VALUES ($1, $2, 'member', $3, $4)`,
        [roomId, userId, wrappedKey ? JSON.stringify(wrappedKey) : null, new Date().toISOString()]
      );
    }

    io.to(`user:${userId}`).emit('room:created', { roomId });
    io.to(`room:${roomId}`).emit('room:updated', { roomId });
    res.json({ ok: true });
  });

  // Supply wrapped key for a member who joined via invite OR rotate group room keys
  router.put('/rooms/:id/keys', async (req, res) => {
    const roomId = req.params.id;
    const { wrappedKeys, incrementVersion } = req.body; // { [userId]: wrappedKeyObj }
    const me = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, req.user.id]);
    if (!me) return res.status(403).json({ error: 'لست عضواً في هذه المحادثة' });

    if (incrementVersion) {
      await execute('UPDATE rooms SET key_version = key_version + 1 WHERE id = $1', [roomId]);
    }

    for (const [uid, wk] of Object.entries(wrappedKeys || {})) {
      await execute(
        'UPDATE room_members SET wrapped_key = $1 WHERE room_id = $2 AND user_id = $3',
        [JSON.stringify(wk), roomId, uid]
      );
      io.to(`user:${uid}`).emit('room:key_updated', { roomId, wrappedKey: wk });
    }

    res.json({ ok: true });
  });

  // Remove a member from a group (owner/admin only) + optional key rotation
  router.delete('/rooms/:id/members/:userId', async (req, res) => {
    const { id: roomId, userId } = req.params;
    const me = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, req.user.id]);
    if (!me || (me.role !== 'owner' && req.user.role !== 'admin')) {
      return res.status(403).json({ error: 'فقط منشئ المجموعة أو الأدمن يمكنه إزالة الأعضاء' });
    }

    await execute('DELETE FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, userId]);
    if (req.body?.wrappedKeys) {
      await execute('UPDATE rooms SET key_version = key_version + 1 WHERE id = $1', [roomId]);
      for (const [uid, wk] of Object.entries(req.body.wrappedKeys)) {
        await execute(
          'UPDATE room_members SET wrapped_key = $1 WHERE room_id = $2 AND user_id = $3',
          [JSON.stringify(wk), roomId, uid]
        );
      }
    }

    io.to(`user:${userId}`).emit('room:removed', { roomId });
    io.to(`room:${roomId}`).emit('room:updated', { roomId });
    res.json({ ok: true });
  });

  // Fetch encrypted messages for a room
  router.get('/rooms/:id/messages', async (req, res) => {
    const roomId = req.params.id;
    const me = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, req.user.id]);
    if (!me) return res.status(403).json({ error: 'لست عضواً في هذه المحادثة' });

    const limit = Math.min(Number(req.query.limit || 80), 200);
    const rows = await queryAll(
      `SELECT m.*, u.display_name as sender_name, u.username as sender_username, u.avatar_color as sender_color
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.room_id = $1
       ORDER BY m.created_at DESC
       LIMIT $2`,
      [roomId, limit]
    );

    res.json({
      messages: rows.reverse().map((m) => ({
        id: m.id,
        roomId: m.room_id,
        senderId: m.sender_id,
        senderName: m.sender_name,
        senderUsername: m.sender_username,
        senderColor: m.sender_color,
        msgType: m.msg_type,
        ciphertext: m.ciphertext,
        iv: m.iv,
        keyVersion: Number(m.key_version),
        replyToId: m.reply_to_id,
        createdAt: m.created_at
      }))
    });
  });

  // Send an E2EE encrypted message (server stores ONLY ciphertext + iv)
  router.post('/rooms/:id/messages', async (req, res) => {
    const roomId = req.params.id;
    const me = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, req.user.id]);
    if (!me) return res.status(403).json({ error: 'لست عضواً في هذه المحادثة' });

    const { ciphertext, iv, keyVersion = 1, msgType = 'text', replyToId = null } = req.body;
    if (!ciphertext || !iv) {
      return res.status(400).json({ error: 'الرسالة المشفرة غير مكتملة' });
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await execute(
      `INSERT INTO messages (id, room_id, sender_id, msg_type, ciphertext, iv, key_version, reply_to_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, roomId, req.user.id, msgType, ciphertext, iv, Number(keyVersion), replyToId, now]
    );
    await execute('UPDATE rooms SET updated_at = $1 WHERE id = $2', [now, roomId]);

    const message = {
      id,
      roomId,
      senderId: req.user.id,
      senderName: req.user.display_name,
      senderUsername: req.user.username,
      senderColor: req.user.avatar_color,
      msgType,
      ciphertext,
      iv,
      keyVersion: Number(keyVersion),
      replyToId,
      createdAt: now
    };

    const members = await queryAll('SELECT user_id FROM room_members WHERE room_id = $1', [roomId]);
    for (const m of members) {
      io.to(`user:${m.user_id}`).emit('message:new', message);
    }

    // Privacy-preserving push notification (never contains plaintext!)
    const offlineRecipients = members
      .map((m) => m.user_id)
      .filter((uid) => uid !== req.user.id && !onlineUsers.has(uid));

    if (offlineRecipients.length) {
      sendPushToUsers(offlineRecipients, {
        type: 'message',
        roomId,
        title: `رسالة مشفّرة من ${req.user.display_name}`,
        body: msgType === 'voice' ? 'رسالة صوتية مشفّرة' : msgType === 'file' ? 'ملف مشفّر' : 'اضغط لقراءة الرسالة المشفّرة',
        url: `/?room=${roomId}`
      }).catch(() => {});
    }

    res.status(201).json({ message });
  });

  // Upload encrypted binary file / voice note (opaque ciphertext blob)
  router.post('/rooms/:id/files', upload.single('file'), async (req, res) => {
    const roomId = req.params.id;
    const me = await queryOne('SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2', [roomId, req.user.id]);
    if (!me) {
      if (req.file?.path) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: 'لست عضواً في هذه المحادثة' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'لم يتم إرسال ملف' });
    }

    const fileId = crypto.randomUUID();
    await execute(
      `INSERT INTO files (id, room_id, uploader_id, storage_path, size_bytes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [fileId, roomId, req.user.id, req.file.filename, req.file.size, new Date().toISOString()]
    );

    res.status(201).json({ fileId, sizeBytes: req.file.size });
  });

  // Download encrypted binary blob
  router.get('/files/:fileId', async (req, res) => {
    const file = await queryOne('SELECT * FROM files WHERE id = $1', [req.params.fileId]);
    if (!file) return res.status(404).json({ error: 'الملف غير موجود' });

    const me = await queryOne(
      'SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2',
      [file.room_id, req.user.id]
    );
    if (!me) return res.status(403).json({ error: 'غير مصرّح لك بتحميل هذا الملف' });

    const fullPath = path.join(getDataDir(), 'uploads', path.basename(file.storage_path));
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'الملف غير متوفر' });

    res.setHeader('Content-Type', 'application/octet-stream');
    res.sendFile(fullPath);
  });

  // Web Push subscriptions
  router.post('/push/subscribe', async (req, res) => {
    try {
      await saveSubscription(req.user.id, req.body.subscription);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/push/unsubscribe', async (req, res) => {
    await removeSubscription(req.user.id, req.body.endpoint);
    res.json({ ok: true });
  });

  return router;
}
