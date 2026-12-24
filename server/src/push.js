import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import webpush from 'web-push';
import { execute, getDataDir, queryAll } from './db.js';

let vapidKeys = null;

export function initPush() {
  const envPublic = process.env.VAPID_PUBLIC_KEY;
  const envPrivate = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@hams.local';

  if (envPublic && envPrivate) {
    vapidKeys = { publicKey: envPublic, privateKey: envPrivate };
  } else {
    const keyFile = path.join(getDataDir(), 'vapid.json');
    if (fs.existsSync(keyFile)) {
      vapidKeys = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
    } else {
      vapidKeys = webpush.generateVAPIDKeys();
      fs.writeFileSync(keyFile, JSON.stringify(vapidKeys, null, 2), { mode: 0o600 });
    }
  }

  try {
    webpush.setVapidDetails(subject, vapidKeys.publicKey, vapidKeys.privateKey);
  } catch (err) {
    console.warn('[Push] Failed to configure VAPID details:', err.message);
  }
}

export function getVapidPublicKey() {
  return vapidKeys?.publicKey || null;
}

export async function saveSubscription(userId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('بيانات الاشتراك بالإشعارات غير صالحة');
  }
  const now = new Date().toISOString();
  await execute('DELETE FROM push_subscriptions WHERE endpoint = $1', [subscription.endpoint]);
  await execute(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [crypto.randomUUID(), userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, now]
  );
}

export async function removeSubscription(userId, endpoint) {
  await execute('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, endpoint]);
}

export async function sendPushToUsers(userIds, payload) {
  if (!vapidKeys || !userIds.length) return;
  for (const userId of userIds) {
    const subs = await queryAll('SELECT * FROM push_subscriptions WHERE user_id = $1', [userId]);
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth }
          },
          JSON.stringify(payload),
          { TTL: payload.type === 'call' ? 60 : 86400 }
        );
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          await execute('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
        }
      }
    }
  }
}
