import crypto from 'node:crypto';
import express from 'express';
import { execute, queryAll, queryOne } from './db.js';
import { adminMiddleware, authMiddleware } from './auth.js';

export function createAdminRouter() {
  const router = express.Router();
  router.use(authMiddleware, adminMiddleware);

  // List all invites
  router.get('/invites', async (_req, res) => {
    const invites = await queryAll(
      `SELECT i.*, u.display_name as used_by_name, u.username as used_by_username, r.name as auto_room_name
       FROM invites i
       LEFT JOIN users u ON u.id = i.used_by
       LEFT JOIN rooms r ON r.id = i.auto_room_id
       ORDER BY i.created_at DESC`
    );
    res.json({
      invites: invites.map((i) => ({
        id: i.id,
        code: i.code,
        note: i.note,
        autoRoomId: i.auto_room_id,
        autoRoomName: i.auto_room_name,
        maxUses: Number(i.max_uses),
        useCount: Number(i.use_count),
        expiresAt: i.expires_at,
        revoked: Boolean(i.revoked),
        usedByName: i.used_by_name,
        usedByUsername: i.used_by_username,
        usedAt: i.used_at,
        createdAt: i.created_at
      }))
    });
  });

  // Create single-use or multi-use invite
  router.post('/invites', async (req, res) => {
    const note = String(req.body.note || '').trim().slice(0, 80) || null;
    const expiresInHours = Math.min(Math.max(Number(req.body.expiresInHours || 24), 1), 720);
    const maxUses = Math.min(Math.max(Number(req.body.maxUses || 1), 1), 50);
    const autoRoomId = req.body.autoRoomId || null;

    if (autoRoomId) {
      const room = await queryOne('SELECT id FROM rooms WHERE id = $1 AND type = $2', [autoRoomId, 'group']);
      if (!room) {
        return res.status(400).json({ error: 'المجموعة المختارة غير موجودة' });
      }
    }

    const id = crypto.randomUUID();
    const code = crypto.randomBytes(12).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresInHours * 3600_000).toISOString();

    await execute(
      `INSERT INTO invites (id, code, created_by, note, auto_room_id, max_uses, use_count, expires_at, revoked, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7, 0, $8)`,
      [id, code, req.user.id, note, autoRoomId, maxUses, expiresAt, now.toISOString()]
    );

    const baseUrl = process.env.APP_ORIGIN || `${req.protocol}://${req.get('host')}`;
    res.status(201).json({
      invite: {
        id,
        code,
        note,
        autoRoomId,
        maxUses,
        useCount: 0,
        expiresAt,
        revoked: false,
        createdAt: now.toISOString()
      },
      inviteUrl: `${baseUrl}/invite/${code}`
    });
  });

  // Revoke invite
  router.delete('/invites/:id', async (req, res) => {
    await execute('UPDATE invites SET revoked = 1 WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  });

  // List all users for admin management
  router.get('/users', async (_req, res) => {
    const users = await queryAll(
      'SELECT id, username, display_name, role, disabled, key_fingerprint, avatar_color, created_at, last_seen_at FROM users ORDER BY created_at ASC'
    );
    res.json({
      users: users.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        role: u.role,
        disabled: Boolean(u.disabled),
        keyFingerprint: u.key_fingerprint,
        avatarColor: u.avatar_color,
        createdAt: u.created_at,
        lastSeenAt: u.last_seen_at
      }))
    });
  });

  // Enable / disable user or update role
  router.patch('/users/:id', async (req, res) => {
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'لا يمكنك تعديل حالة حسابك الشخصي' });
    }
    const target = await queryOne('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!target) {
      return res.status(404).json({ error: 'المستخدم غير موجود' });
    }
    const disabled = req.body.disabled !== undefined ? (req.body.disabled ? 1 : 0) : target.disabled;
    const role = req.body.role === 'admin' || req.body.role === 'member' ? req.body.role : target.role;

    await execute('UPDATE users SET disabled = $1, role = $2 WHERE id = $3', [disabled, role, target.id]);
    res.json({ ok: true, disabled: Boolean(disabled), role });
  });

  return router;
}
