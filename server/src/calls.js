import express from 'express';
import { AccessToken } from 'livekit-server-sdk';
import { authMiddleware } from './auth.js';
import { queryAll, queryOne } from './db.js';
import { sendPushToUsers } from './push.js';

// Track active calls in memory: roomId -> { callId, roomId, type ('audio'|'video'), startedBy, startedAt, participants: Map<userId, { userId, displayName, avatarColor }> }
export const activeCalls = new Map();

export function isLiveKitConfigured() {
  return Boolean(process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET && process.env.LIVEKIT_PUBLIC_URL);
}

export function getPublicLiveKitUrl() {
  return process.env.LIVEKIT_PUBLIC_URL || null;
}

export function serializeActiveCall(call) {
  if (!call) return null;
  return {
    callId: call.callId,
    roomId: call.roomId,
    type: call.type,
    startedBy: call.startedBy,
    startedAt: call.startedAt,
    participants: Array.from(call.participants.values())
  };
}

export function createCallsRouter(io) {
  const router = express.Router();
  router.use(authMiddleware);

  // Issue a LiveKit E2EE media token (or fall back to P2P WebRTC signaling mode if LiveKit isn't configured)
  router.post('/:roomId/token', async (req, res) => {
    const { roomId } = req.params;
    const member = await queryOne(
      'SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, req.user.id]
    );
    if (!member) {
      return res.status(403).json({ error: 'لست عضواً في هذه المحادثة' });
    }

    const roomName = `hams_${roomId}`;

    if (isLiveKitConfigured()) {
      const at = new AccessToken(
        process.env.LIVEKIT_API_KEY,
        process.env.LIVEKIT_API_SECRET,
        {
          identity: req.user.id,
          name: req.user.display_name,
          ttl: '4h',
          metadata: JSON.stringify({
            username: req.user.username,
            avatarColor: req.user.avatar_color
          })
        }
      );

      at.addGrant({
        roomJoin: true,
        room: roomName,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true
      });

      const token = await at.toJwt();
      return res.json({
        mode: 'livekit',
        url: getPublicLiveKitUrl(),
        token,
        roomName,
        e2eeRequired: true
      });
    }

    // Local/dev fallback: P2P mesh WebRTC over Socket.io
    return res.json({
      mode: 'p2p',
      roomName,
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ],
      e2eeRequired: true
    });
  });

  // Ring members of a room to start or join a call
  router.post('/:roomId/ring', async (req, res) => {
    const { roomId } = req.params;
    const callType = req.body.type === 'video' ? 'video' : 'audio';

    const room = await queryOne('SELECT * FROM rooms WHERE id = $1', [roomId]);
    const member = await queryOne(
      'SELECT * FROM room_members WHERE room_id = $1 AND user_id = $2',
      [roomId, req.user.id]
    );
    if (!room || !member) {
      return res.status(403).json({ error: 'لست عضواً في هذه المحادثة' });
    }

    let call = activeCalls.get(roomId);
    const isNew = !call;
    if (!call) {
      call = {
        callId: `${roomId}-${Date.now()}`,
        roomId,
        type: callType,
        startedBy: req.user.id,
        startedAt: new Date().toISOString(),
        participants: new Map()
      };
      activeCalls.set(roomId, call);
    }

    call.participants.set(req.user.id, {
      userId: req.user.id,
      displayName: req.user.display_name,
      username: req.user.username,
      avatarColor: req.user.avatar_color
    });

    const payload = serializeActiveCall(call);
    const members = await queryAll('SELECT user_id FROM room_members WHERE room_id = $1', [roomId]);
    const otherIds = members.map((m) => m.user_id).filter((id) => id !== req.user.id);

    for (const uid of otherIds) {
      io.to(`user:${uid}`).emit('call:incoming', {
        call: payload,
        roomName: room.type === 'group' ? room.name : req.user.display_name,
        roomType: room.type,
        caller: {
          id: req.user.id,
          displayName: req.user.display_name,
          avatarColor: req.user.avatar_color
        }
      });
    }
    io.to(`room:${roomId}`).emit('call:updated', { call: payload });

    if (isNew && otherIds.length) {
      sendPushToUsers(otherIds, {
        type: 'call',
        roomId,
        title: callType === 'video' ? 'مكالمة فيديو مشفّرة واردة' : 'مكالمة صوتية مشفّرة واردة',
        body: `من ${req.user.display_name}`,
        url: `/?room=${roomId}`
      }).catch(() => {});
    }

    res.json({ call: payload });
  });

  // Leave active call
  router.post('/:roomId/leave', async (req, res) => {
    const { roomId } = req.params;
    removeParticipantFromCall(io, roomId, req.user.id);
    res.json({ ok: true });
  });

  return router;
}

export function removeParticipantFromCall(io, roomId, userId) {
  const call = activeCalls.get(roomId);
  if (!call) return;
  call.participants.delete(userId);
  if (call.participants.size === 0) {
    activeCalls.delete(roomId);
    io.to(`room:${roomId}`).emit('call:ended', { roomId });
  } else {
    io.to(`room:${roomId}`).emit('call:updated', { call: serializeActiveCall(call) });
  }
}

export function removeUserFromAllCalls(io, userId) {
  for (const [roomId, call] of activeCalls.entries()) {
    if (call.participants.has(userId)) {
      removeParticipantFromCall(io, roomId, userId);
    }
  }
}
