import { execute, queryAll, queryOne } from './db.js';

/**
 * Determine which active user IDs are visible to `viewer`.
 *
 * Rules:
 * - Admins always see everyone.
 * - A viewer always sees themselves.
 * - If viewer.visibility_mode === 'custom', they ONLY see users explicitly listed in `user_visibility` for them.
 * - If viewer.visibility_mode === 'all' (default), they see everyone except users with `hidden_from_others = 1`
 *   (unless that target was explicitly whitelisted in `user_visibility`).
 */
export async function getVisibleUserIdsForViewer(viewer, candidateUsers) {
  if (!viewer) return new Set();
  if (viewer.role === 'admin') {
    return new Set(candidateUsers.map((u) => u.id));
  }

  const rows = await queryAll('SELECT target_id FROM user_visibility WHERE viewer_id = $1', [viewer.id]);
  const explicitAllowed = new Set(rows.map((r) => r.target_id));
  const mode = viewer.visibility_mode || 'all';

  const visible = new Set([viewer.id]);
  for (const target of candidateUsers) {
    if (target.id === viewer.id) {
      visible.add(target.id);
      continue;
    }
    if (mode === 'custom') {
      if (explicitAllowed.has(target.id)) {
        visible.add(target.id);
      }
    } else {
      const hidden = Boolean(target.hidden_from_others);
      if (!hidden || explicitAllowed.has(target.id)) {
        visible.add(target.id);
      }
    }
  }
  return visible;
}

export async function canViewerSeeTarget(viewer, targetId) {
  if (!viewer || !targetId) return false;
  if (viewer.id === targetId || viewer.role === 'admin') return true;

  const target = await queryOne('SELECT id, disabled, hidden_from_others FROM users WHERE id = $1', [targetId]);
  if (!target || target.disabled) return false;

  const mode = viewer.visibility_mode || 'all';
  const row = await queryOne('SELECT 1 as ok FROM user_visibility WHERE viewer_id = $1 AND target_id = $2', [
    viewer.id,
    targetId
  ]);

  if (mode === 'custom') {
    return Boolean(row);
  }
  return !Boolean(target.hidden_from_others) || Boolean(row);
}

export async function setUserVisibility(viewerId, { visibilityMode, hiddenFromOthers, visibleUserIds }) {
  const mode = visibilityMode === 'custom' ? 'custom' : 'all';
  const hidden = hiddenFromOthers ? 1 : 0;

  await execute('UPDATE users SET visibility_mode = $1, hidden_from_others = $2 WHERE id = $3', [
    mode,
    hidden,
    viewerId
  ]);

  await execute('DELETE FROM user_visibility WHERE viewer_id = $1', [viewerId]);

  const now = new Date().toISOString();
  const uniqueTargets = Array.from(new Set((visibleUserIds || []).filter((id) => id && id !== viewerId)));
  if (mode === 'custom') {
    for (const targetId of uniqueTargets) {
      await execute(
        'INSERT INTO user_visibility (viewer_id, target_id, created_at) VALUES ($1, $2, $3)',
        [viewerId, targetId, now]
      );
    }
  }
}

export async function applyAdminOnlyToAllMembers() {
  const admins = await queryAll("SELECT id FROM users WHERE role = 'admin' AND disabled = 0");
  const members = await queryAll("SELECT id FROM users WHERE role != 'admin'");
  const adminIds = admins.map((a) => a.id);
  const now = new Date().toISOString();

  for (const m of members) {
    await execute("UPDATE users SET visibility_mode = 'custom', hidden_from_others = 1 WHERE id = $1", [m.id]);
    await execute('DELETE FROM user_visibility WHERE viewer_id = $1', [m.id]);
    for (const aid of adminIds) {
      await execute('INSERT INTO user_visibility (viewer_id, target_id, created_at) VALUES ($1, $2, $3)', [
        m.id,
        aid,
        now
      ]);
    }
  }
}

export async function applyOpenAllToAllMembers() {
  const members = await queryAll("SELECT id FROM users WHERE role != 'admin'");
  for (const m of members) {
    await execute("UPDATE users SET visibility_mode = 'all', hidden_from_others = 0 WHERE id = $1", [m.id]);
    await execute('DELETE FROM user_visibility WHERE viewer_id = $1', [m.id]);
  }
}
