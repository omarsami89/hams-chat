import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} from '@simplewebauthn/server';
import { execute, queryAll, queryOne } from './db.js';
import { getVapidPublicKey } from './push.js';
import { isLiveKitConfigured, getPublicLiveKitUrl } from './calls.js';

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const RP_NAME = process.env.APP_NAME || 'همس — Hams';

// In-memory short-lived WebAuthn challenges
const challenges = new Map();

const AVATAR_COLORS = [
  '#0f766e', '#047857', '#0369a1', '#b45309',
  '#be123c', '#1d4ed8', '#0f5c4d', '#4d7c0f'
];

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, keyHex] = (storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function computeKeyFingerprint(publicKeyJson) {
  const hash = crypto.createHash('sha256').update(publicKeyJson).digest('hex');
  return hash.slice(0, 32).toUpperCase();
}

function getRpConfig(req) {
  const originHeader = req.headers.origin;
  let origin = process.env.APP_ORIGIN || originHeader || `http://${req.headers.host}`;
  let rpID = process.env.RP_ID;
  try {
    const parsed = new URL(origin);
    if (!rpID) rpID = parsed.hostname;
  } catch {
    rpID = 'localhost';
    origin = 'http://localhost:3001';
  }
  return { rpID, origin };
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

export async function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً' });
  }
  try {
    const payload = verifyToken(token);
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [payload.sub]);
    if (!user || user.disabled) {
      return res.status(401).json({ error: 'الحساب غير نشط أو تم إيقافه' });
    }
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً' });
  }
}

export function adminMiddleware(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'هذه الصلاحية للأدمن فقط' });
  }
  next();
}

function sanitizeUser(user, includeBackup = false) {
  const base = {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    publicKey: JSON.parse(user.public_key),
    keyFingerprint: user.key_fingerprint,
    avatarColor: user.avatar_color,
    createdAt: user.created_at,
    lastSeenAt: user.last_seen_at
  };
  if (includeBackup) {
    base.keyBackup = user.key_backup ? JSON.parse(user.key_backup) : null;
  }
  return base;
}

export function createAuthRouter(io) {
  const router = express.Router();

  router.get('/status', async (_req, res) => {
    const row = await queryOne('SELECT COUNT(*) as count FROM users');
    const count = Number(row?.count || 0);
    res.json({
      initialized: count > 0,
      requiresBootstrapToken: Boolean(process.env.ADMIN_BOOTSTRAP_TOKEN),
      vapidPublicKey: getVapidPublicKey(),
      livekitEnabled: isLiveKitConfigured(),
      livekitUrl: getPublicLiveKitUrl()
    });
  });

  // First-time Admin bootstrap
  router.post('/bootstrap', async (req, res) => {
    try {
      const row = await queryOne('SELECT COUNT(*) as count FROM users');
      if (Number(row?.count || 0) > 0) {
        return res.status(403).json({ error: 'تم إعداد النظام مسبقاً. التسجيل يتم عبر رابط دعوة فقط.' });
      }

      const requiredToken = process.env.ADMIN_BOOTSTRAP_TOKEN;
      if (requiredToken && req.body.bootstrapToken !== requiredToken) {
        return res.status(403).json({ error: 'رمز التهيئة الأولية (Bootstrap Token) غير صحيح' });
      }

      const username = String(req.body.username || '').trim().toLowerCase();
      const displayName = String(req.body.displayName || '').trim();
      const password = String(req.body.password || '');
      const publicKey = req.body.publicKey;
      const keyBackup = req.body.keyBackup || null;

      if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
        return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون بين 3 و 24 حرفاً إنجليزياً أو أرقاماً' });
      }
      if (displayName.length < 2 || displayName.length > 40) {
        return res.status(400).json({ error: 'الاسم الظاهر يجب أن يكون بين حرفين و 40 حرفاً' });
      }
      if (password.length < 8) {
        return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' });
      }
      if (!publicKey || typeof publicKey !== 'object') {
        return res.status(400).json({ error: 'مفتاح التشفير العام مفقود' });
      }

      const now = new Date().toISOString();
      const publicKeyJson = JSON.stringify(publicKey);
      const id = crypto.randomUUID();
      const avatarColor = AVATAR_COLORS[0];

      await execute(
        `INSERT INTO users (id, username, display_name, password_hash, role, disabled, public_key, key_fingerprint, key_backup, avatar_color, created_at, last_seen_at)
         VALUES ($1, $2, $3, $4, 'admin', 0, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          username,
          displayName,
          hashPassword(password),
          publicKeyJson,
          computeKeyFingerprint(publicKeyJson),
          keyBackup ? JSON.stringify(keyBackup) : null,
          avatarColor,
          now,
          now
        ]
      );

      const user = await queryOne('SELECT * FROM users WHERE id = $1', [id]);
      const token = signToken(user);
      res.status(201).json({ token, user: sanitizeUser(user, true) });
    } catch (err) {
      console.error('[Auth] Bootstrap error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء إنشاء حساب الأدمن' });
    }
  });

  // Public invite inspection
  router.get('/invite/:code', async (req, res) => {
    const code = String(req.params.code || '').trim();
    const invite = await queryOne(
      `SELECT i.*, u.display_name as inviter_name, r.name as auto_room_name
       FROM invites i
       JOIN users u ON u.id = i.created_by
       LEFT JOIN rooms r ON r.id = i.auto_room_id
       WHERE i.code = $1`,
      [code]
    );

    if (!invite) {
      return res.status(404).json({ valid: false, error: 'رابط الدعوة غير موجود' });
    }
    if (invite.revoked) {
      return res.status(410).json({ valid: false, error: 'تم إلغاء رابط الدعوة من قِبل الأدمن' });
    }
    if (invite.use_count >= invite.max_uses) {
      return res.status(410).json({ valid: false, error: 'تم استخدام رابط الدعوة هذا مسبقاً' });
    }
    if (new Date(invite.expires_at).getTime() < Date.now()) {
      return res.status(410).json({ valid: false, error: 'انتهت صلاحية رابط الدعوة' });
    }

    res.json({
      valid: true,
      note: invite.note,
      inviterName: invite.inviter_name,
      autoRoomName: invite.auto_room_name,
      expiresAt: invite.expires_at
    });
  });

  // Invite-only registration
  router.post('/register', async (req, res) => {
    try {
      const code = String(req.body.inviteCode || '').trim();
      const username = String(req.body.username || '').trim().toLowerCase();
      const displayName = String(req.body.displayName || '').trim();
      const password = String(req.body.password || '');
      const publicKey = req.body.publicKey;
      const keyBackup = req.body.keyBackup || null;

      const invite = await queryOne('SELECT * FROM invites WHERE code = $1', [code]);
      if (!invite || invite.revoked || invite.use_count >= invite.max_uses || new Date(invite.expires_at).getTime() < Date.now()) {
        return res.status(403).json({ error: 'رابط الدعوة غير صالح أو منتهي الصلاحية' });
      }

      if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
        return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون بين 3 و 24 حرفاً إنجليزياً أو أرقاماً' });
      }
      if (displayName.length < 2 || displayName.length > 40) {
        return res.status(400).json({ error: 'الاسم الظاهر يجب أن يكون بين حرفين و 40 حرفاً' });
      }
      if (password.length < 8) {
        return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' });
      }
      if (!publicKey || typeof publicKey !== 'object') {
        return res.status(400).json({ error: 'مفتاح التشفير العام مفقود' });
      }

      const existing = await queryOne('SELECT id FROM users WHERE username = $1', [username]);
      if (existing) {
        return res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل، اختر اسماً آخر' });
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const publicKeyJson = JSON.stringify(publicKey);
      const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

      await execute(
        `INSERT INTO users (id, username, display_name, password_hash, role, disabled, public_key, key_fingerprint, key_backup, avatar_color, created_at, last_seen_at)
         VALUES ($1, $2, $3, $4, 'member', 0, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          username,
          displayName,
          hashPassword(password),
          publicKeyJson,
          computeKeyFingerprint(publicKeyJson),
          keyBackup ? JSON.stringify(keyBackup) : null,
          avatarColor,
          now,
          now
        ]
      );

      await execute(
        `UPDATE invites SET use_count = use_count + 1, used_by = $1, used_at = $2 WHERE id = $3`,
        [id, now, invite.id]
      );

      // If invite was created with restricted visibility, isolate new user so they only see the inviter (admin)
      if (invite.restricted_to_creator) {
        const { setUserVisibility } = await import('./visibility.js');
        await setUserVisibility(id, {
          visibilityMode: 'custom',
          hiddenFromOthers: true,
          visibleUserIds: [invite.created_by]
        });
      }

      // Optional auto-join group (wrapped_key will be provided by group owner/members when they connect)
      if (invite.auto_room_id) {
        const room = await queryOne('SELECT id FROM rooms WHERE id = $1', [invite.auto_room_id]);
        if (room) {
          await execute(
            `INSERT INTO room_members (room_id, user_id, role, wrapped_key, joined_at)
             VALUES ($1, $2, 'member', NULL, $3)`,
            [room.id, id, now]
          );
          io?.to(`room:${room.id}`).emit('room:member_needs_key', {
            roomId: room.id,
            userId: id,
            publicKey
          });
        }
      }

      const user = await queryOne('SELECT * FROM users WHERE id = $1', [id]);
      io?.emit('user:joined', {
        id: user.id,
        username: user.username,
        displayName: user.display_name
      });

      const token = signToken(user);
      res.status(201).json({ token, user: sanitizeUser(user, true) });
    } catch (err) {
      console.error('[Auth] Register error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء إنشاء الحساب' });
    }
  });

  // Password login
  router.post('/login', async (req, res) => {
    const username = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    const user = await queryOne('SELECT * FROM users WHERE username = $1', [username]);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }
    if (user.disabled) {
      return res.status(403).json({ error: 'تم إيقاف هذا الحساب من قِبل الأدمن' });
    }

    await execute('UPDATE users SET last_seen_at = $1 WHERE id = $2', [new Date().toISOString(), user.id]);
    const token = signToken(user);
    res.json({ token, user: sanitizeUser(user, true) });
  });

  // Current profile + passkeys
  router.get('/me', authMiddleware, async (req, res) => {
    const passkeys = await queryAll(
      'SELECT id, device_name, created_at FROM passkeys WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json({
      user: sanitizeUser(req.user, true),
      passkeys: passkeys.map((p) => ({ id: p.id, deviceName: p.device_name, createdAt: p.created_at }))
    });
  });

  // Update encrypted key backup vault
  router.put('/key-backup', authMiddleware, async (req, res) => {
    const { keyBackup, publicKey } = req.body;
    if (!keyBackup || typeof keyBackup !== 'object') {
      return res.status(400).json({ error: 'بيانات النسخة الاحتياطية المشفرة مفقودة' });
    }
    if (publicKey && typeof publicKey === 'object') {
      const publicKeyJson = JSON.stringify(publicKey);
      await execute(
        'UPDATE users SET key_backup = $1, public_key = $2, key_fingerprint = $3 WHERE id = $4',
        [JSON.stringify(keyBackup), publicKeyJson, computeKeyFingerprint(publicKeyJson), req.user.id]
      );
    } else {
      await execute('UPDATE users SET key_backup = $1 WHERE id = $2', [JSON.stringify(keyBackup), req.user.id]);
    }
    res.json({ ok: true });
  });

  // --- Passkeys (WebAuthn: Face ID / Touch ID / Windows Hello) ---
  router.post('/passkey/register-options', authMiddleware, async (req, res) => {
    try {
      const { rpID } = getRpConfig(req);
      const existing = await queryAll('SELECT credential_id, transports FROM passkeys WHERE user_id = $1', [req.user.id]);

      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID,
        userName: req.user.username,
        userDisplayName: req.user.display_name,
        attestationType: 'none',
        excludeCredentials: existing.map((c) => ({
          id: c.credential_id,
          transports: c.transports ? JSON.parse(c.transports) : undefined
        })),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'preferred'
        }
      });

      challenges.set(`reg:${req.user.id}`, { challenge: options.challenge, expiresAt: Date.now() + 300_000 });
      res.json(options);
    } catch (err) {
      console.error('[Passkey] register-options error:', err);
      res.status(500).json({ error: 'تعذر تجهيز خيارات البصمة (Passkey)' });
    }
  });

  router.post('/passkey/register-verify', authMiddleware, async (req, res) => {
    try {
      const { rpID, origin } = getRpConfig(req);
      const saved = challenges.get(`reg:${req.user.id}`);
      if (!saved || saved.expiresAt < Date.now()) {
        return res.status(400).json({ error: 'انتهت مهلة التحقق، حاول مجدداً' });
      }
      challenges.delete(`reg:${req.user.id}`);

      const verification = await verifyRegistrationResponse({
        response: req.body.response,
        expectedChallenge: saved.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID
      });

      if (!verification.verified || !verification.registrationInfo) {
        return res.status(400).json({ error: 'فشل التحقق من البصمة' });
      }

      const { credential } = verification.registrationInfo;
      const id = crypto.randomUUID();
      const deviceName = String(req.body.deviceName || 'جهاز موثوق').slice(0, 60);
      await execute(
        `INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports, device_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          req.user.id,
          credential.id,
          Buffer.from(credential.publicKey).toString('base64url'),
          credential.counter || 0,
          JSON.stringify(credential.transports || []),
          deviceName,
          new Date().toISOString()
        ]
      );

      res.json({ verified: true, passkey: { id, deviceName } });
    } catch (err) {
      console.error('[Passkey] register-verify error:', err);
      res.status(400).json({ error: 'فشل حفظ مفتاح البصمة (Passkey)' });
    }
  });

  router.post('/passkey/login-options', async (req, res) => {
    try {
      const { rpID } = getRpConfig(req);
      const username = String(req.body.username || '').trim().toLowerCase();
      const user = await queryOne('SELECT * FROM users WHERE username = $1', [username]);
      if (!user || user.disabled) {
        return res.status(404).json({ error: 'لا يوجد حساب بهذا الاسم' });
      }
      const userPasskeys = await queryAll('SELECT * FROM passkeys WHERE user_id = $1', [user.id]);
      if (!userPasskeys.length) {
        return res.status(400).json({ error: 'لم يتم تفعيل البصمة (Passkey) لهذا الحساب بعد' });
      }

      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'preferred',
        allowCredentials: userPasskeys.map((p) => ({
          id: p.credential_id,
          transports: p.transports ? JSON.parse(p.transports) : undefined
        }))
      });

      challenges.set(`auth:${user.id}`, { challenge: options.challenge, expiresAt: Date.now() + 300_000 });
      res.json({ options, userId: user.id });
    } catch (err) {
      console.error('[Passkey] login-options error:', err);
      res.status(500).json({ error: 'تعذر تجهيز الدخول بالبصمة' });
    }
  });

  router.post('/passkey/login-verify', async (req, res) => {
    try {
      const { rpID, origin } = getRpConfig(req);
      const { userId, response } = req.body;
      const saved = challenges.get(`auth:${userId}`);
      if (!saved || saved.expiresAt < Date.now()) {
        return res.status(400).json({ error: 'انتهت مهلة التحقق' });
      }
      challenges.delete(`auth:${userId}`);

      const passkey = await queryOne(
        'SELECT * FROM passkeys WHERE user_id = $1 AND credential_id = $2',
        [userId, response?.id]
      );
      if (!passkey) {
        return res.status(404).json({ error: 'مفتاح البصمة غير معروف' });
      }

      const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: saved.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: passkey.credential_id,
          publicKey: Buffer.from(passkey.public_key, 'base64url'),
          counter: Number(passkey.counter || 0),
          transports: passkey.transports ? JSON.parse(passkey.transports) : undefined
        }
      });

      if (!verification.verified) {
        return res.status(401).json({ error: 'فشل التحقق من البصمة' });
      }

      await execute('UPDATE passkeys SET counter = $1 WHERE id = $2', [
        verification.authenticationInfo.newCounter,
        passkey.id
      ]);

      const user = await queryOne('SELECT * FROM users WHERE id = $1', [userId]);
      await execute('UPDATE users SET last_seen_at = $1 WHERE id = $2', [new Date().toISOString(), user.id]);
      const token = signToken(user);
      res.json({ token, user: sanitizeUser(user, true) });
    } catch (err) {
      console.error('[Passkey] login-verify error:', err);
      res.status(401).json({ error: 'فشل تسجيل الدخول بالبصمة' });
    }
  });

  router.delete('/passkey/:id', authMiddleware, async (req, res) => {
    await execute('DELETE FROM passkeys WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    res.json({ ok: true });
  });

  return router;
}
