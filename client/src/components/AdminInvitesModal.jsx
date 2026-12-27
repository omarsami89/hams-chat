import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  UserPlus,
  Copy,
  Check,
  Share2,
  Trash2,
  Shield,
  Ban,
  CheckCircle2,
  Link2,
  Eye,
  EyeOff,
  Users,
  Lock
} from 'lucide-react';
import { api } from '../services/api.js';

export default function AdminInvitesModal({ rooms, onClose }) {
  const [tab, setTab] = useState('invites');
  const [invites, setInvites] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  // Create invite form
  const [note, setNote] = useState('');
  const [expiresInHours, setExpiresInHours] = useState(24);
  const [maxUses, setMaxUses] = useState(1);
  const [autoRoomId, setAutoRoomId] = useState('');
  const [restrictedToCreator, setRestrictedToCreator] = useState(false);

  // Per-user visibility editor state
  const [editingUserId, setEditingUserId] = useState(null);
  const [draftMode, setDraftMode] = useState('all'); // 'all' | 'admin_only' | 'custom'
  const [draftHidden, setDraftHidden] = useState(false);
  const [draftVisibleIds, setDraftVisibleIds] = useState([]);

  // Latest generated invite + QR
  const [createdInvite, setCreatedInvite] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedId, setCopiedId] = useState('');

  const groupRooms = rooms.filter((r) => r.type === 'group');
  const adminIds = users.filter((u) => u.role === 'admin').map((u) => u.id);

  async function refresh() {
    setError('');
    try {
      const [invRes, usrRes] = await Promise.all([api.getInvites(), api.getAdminUsers()]);
      setInvites(invRes.invites);
      setUsers(usrRes.users);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function flashStatus(msg) {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 3000);
  }

  async function handleCreateInvite(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await api.createInvite({
        note,
        expiresInHours: Number(expiresInHours),
        maxUses: Number(maxUses),
        autoRoomId: autoRoomId || null,
        restrictedToCreator
      });
      const url = `${window.location.origin}/invite/${data.invite.code}`;
      const qr = await QRCode.toDataURL(url, { width: 220, margin: 1, color: { dark: '#0b2e28', light: '#ffffff' } });
      setCreatedInvite({ ...data.invite, url });
      setQrDataUrl(qr);
      setNote('');
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function copyUrl(url, id = 'latest') {
    await navigator.clipboard?.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(''), 2000);
  }

  async function shareUrl(url, inviteNote) {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'دعوة للانضمام إلى همس',
          text: inviteNote ? `دعوة خاصة (${inviteNote}) للانضمام إلى همس المشفّر:` : 'دعوة خاصة للانضمام إلى همس المشفّر:',
          url
        });
        return;
      } catch {
        // user cancelled share
      }
    }
    copyUrl(url);
  }

  async function handleRevoke(id) {
    await api.revokeInvite(id);
    await refresh();
  }

  async function handleToggleUser(u) {
    await api.updateAdminUser(u.id, { disabled: !u.disabled });
    await refresh();
  }

  function isAdminOnlyList(ids) {
    if (!ids || ids.length === 0 || adminIds.length === 0) return false;
    return ids.every((id) => adminIds.includes(id)) && adminIds.every((aid) => ids.includes(aid));
  }

  function getVisibilitySummary(u) {
    if (u.role === 'admin') return { label: 'يرى الجميع (أدمن)', cls: '' };
    if (u.visibilityMode === 'custom') {
      if (isAdminOnlyList(u.visibleUserIds)) {
        return { label: 'يرى الأدمن فقط', cls: 'danger' };
      }
      return { label: `يرى ${u.visibleUserIds.length} أشخاص فقط`, cls: 'neutral' };
    }
    return { label: 'يرى الجميع', cls: '' };
  }

  function openVisibilityEditor(u) {
    if (editingUserId === u.id) {
      setEditingUserId(null);
      return;
    }
    setEditingUserId(u.id);
    setDraftHidden(Boolean(u.hiddenFromOthers));
    if (u.visibilityMode === 'custom') {
      if (isAdminOnlyList(u.visibleUserIds)) {
        setDraftMode('admin_only');
      } else {
        setDraftMode('custom');
      }
      setDraftVisibleIds(u.visibleUserIds || []);
    } else {
      setDraftMode('all');
      setDraftVisibleIds(adminIds);
    }
  }

  function handleDraftModeChange(nextMode) {
    setDraftMode(nextMode);
    if (nextMode === 'admin_only') {
      setDraftVisibleIds(adminIds);
      setDraftHidden(true);
    } else if (nextMode === 'all') {
      setDraftHidden(false);
    } else if (nextMode === 'custom' && draftVisibleIds.length === 0) {
      setDraftVisibleIds(adminIds);
    }
  }

  function toggleTargetUser(targetId) {
    setDraftVisibleIds((prev) =>
      prev.includes(targetId) ? prev.filter((id) => id !== targetId) : [...prev, targetId]
    );
  }

  async function handleSaveVisibility(u) {
    setSavingId(u.id);
    setError('');
    try {
      const isCustom = draftMode !== 'all';
      const visibleUserIds =
        draftMode === 'admin_only' ? adminIds : draftMode === 'custom' ? draftVisibleIds : [];
      await api.updateUserVisibility(u.id, {
        visibilityMode: isCustom ? 'custom' : 'all',
        hiddenFromOthers: draftHidden,
        visibleUserIds
      });
      await refresh();
      setEditingUserId(null);
      flashStatus(`تم تحديث صلاحية الظهور لـ ${u.displayName} فوراً`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingId('');
    }
  }

  async function handleBulkPreset(preset) {
    setSavingId(preset);
    setError('');
    try {
      await api.applyVisibilityPreset(preset);
      await refresh();
      setEditingUserId(null);
      flashStatus(
        preset === 'admin_only'
          ? 'تم تطبيق الوضع الخاص: جميع الأعضاء لا يرون إلا الأدمن فقط'
          : 'تم فتح الظهور: جميع الأعضاء يرون بعضهم البعض الآن'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingId('');
    }
  }

  function getInviteStatus(inv) {
    if (inv.revoked) return { label: 'ملغى', cls: 'danger' };
    if (inv.useCount >= inv.maxUses) return { label: 'مُستخدم', cls: 'neutral' };
    if (new Date(inv.expiresAt).getTime() < Date.now()) return { label: 'منتهي', cls: 'neutral' };
    return { label: 'نشط', cls: '' };
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>
            <UserPlus size={19} color="var(--accent)" />
            لوحة الأدمن — الدعوات وظهور الأعضاء
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="tabs">
            <button
              type="button"
              className={`tab-btn ${tab === 'invites' ? 'active' : ''}`}
              onClick={() => setTab('invites')}
            >
              روابط الدعوات ({invites.length})
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'users' ? 'active' : ''}`}
              onClick={() => setTab('users')}
            >
              الأعضاء والظهور ({users.length})
            </button>
          </div>

          {error && <div className="alert error">{error}</div>}
          {statusMsg && <div className="alert success">{statusMsg}</div>}

          {tab === 'invites' && (
            <>
              <form className="auth-form" onSubmit={handleCreateInvite}>
                <div className="field-group">
                  <label className="field-label" htmlFor="invite-note">
                    ملاحظة للدعوة (اختياري — مثلاً اسم الشخص)
                  </label>
                  <input
                    id="invite-note"
                    className="input"
                    placeholder="مثلاً: دعوة لأحمد"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="invite-expiry">
                      مدة الصلاحية
                    </label>
                    <select
                      id="invite-expiry"
                      className="select"
                      value={expiresInHours}
                      onChange={(e) => setExpiresInHours(e.target.value)}
                    >
                      <option value={1}>ساعة واحدة</option>
                      <option value={24}>24 ساعة (يوم)</option>
                      <option value={168}>7 أيام</option>
                      <option value={720}>30 يوماً</option>
                    </select>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="invite-uses">
                      عدد الاستخدامات
                    </label>
                    <select
                      id="invite-uses"
                      className="select"
                      value={maxUses}
                      onChange={(e) => setMaxUses(e.target.value)}
                    >
                      <option value={1}>استخدام واحد (الأكثر أماناً)</option>
                      <option value={3}>3 أشخاص</option>
                      <option value={5}>5 أشخاص</option>
                      <option value={10}>10 أشخاص</option>
                    </select>
                  </div>
                </div>

                {groupRooms.length > 0 && (
                  <div className="field-group">
                    <label className="field-label" htmlFor="invite-group">
                      إضافة تلقائية إلى مجموعة (اختياري)
                    </label>
                    <select
                      id="invite-group"
                      className="select"
                      value={autoRoomId}
                      onChange={(e) => setAutoRoomId(e.target.value)}
                    >
                      <option value="">بدون مجموعة تلقائية</option>
                      {groupRooms.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label className="vis-checkbox-row">
                  <input
                    type="checkbox"
                    checked={restrictedToCreator}
                    onChange={(e) => setRestrictedToCreator(e.target.checked)}
                  />
                  <span>تقييد الظهور عند التسجيل: لا يرى إلا الأدمن فقط (ومخفي عن باقي الأعضاء)</span>
                </label>

                <button id="btn-create-invite" className="btn btn-primary" type="submit" disabled={loading}>
                  <Link2 size={17} />
                  {loading ? 'جارٍ الإنشاء...' : 'توليد رابط دعوة + QR Code'}
                </button>
              </form>

              {createdInvite && (
                <div className="invite-qr-box">
                  <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>
                    جاهز للإرسال {createdInvite.note ? `— ${createdInvite.note}` : ''}
                  </div>
                  {qrDataUrl && <img src={qrDataUrl} alt="QR Code للدعوة" />}
                  <div className="invite-url-box">{createdInvite.url}</div>
                  <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => shareUrl(createdInvite.url, createdInvite.note)}
                    >
                      <Share2 size={16} />
                      مشاركة
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ flex: 1 }}
                      onClick={() => copyUrl(createdInvite.url, 'latest')}
                    >
                      {copiedId === 'latest' ? <Check size={16} /> : <Copy size={16} />}
                      {copiedId === 'latest' ? 'تم النسخ' : 'نسخ الرابط'}
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {invites.map((inv) => {
                  const st = getInviteStatus(inv);
                  const url = `${window.location.origin}/invite/${inv.code}`;
                  return (
                    <div key={inv.id} className="list-card">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.9rem' }}>{inv.note || 'دعوة خاصة'}</strong>
                          <span className={`badge ${st.cls}`}>{st.label}</span>
                          {inv.restrictedToCreator && <span className="badge neutral">يرى الأدمن فقط</span>}
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
                          استخدام: {inv.useCount}/{inv.maxUses}
                          {inv.usedByName ? ` • سجّل بها: ${inv.usedByName}` : ''}
                          {inv.autoRoomName ? ` • مجموعة: ${inv.autoRoomName}` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {st.label === 'نشط' && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => copyUrl(url, inv.id)}
                              title="نسخ الرابط"
                            >
                              {copiedId === inv.id ? <Check size={16} color="var(--success)" /> : <Copy size={16} />}
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => handleRevoke(inv.id)}
                              title="إلغاء الدعوة"
                            >
                              <Trash2 size={16} color="var(--danger)" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'users' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="vis-bulk-box">
                <div style={{ fontSize: '0.84rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Eye size={16} color="var(--accent)" />
                  تحكم سريع في ظهور الأشخاص للجميع:
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1, minWidth: 150, padding: '8px 12px', fontSize: '0.8rem' }}
                    onClick={() => handleBulkPreset('admin_only')}
                    disabled={Boolean(savingId)}
                  >
                    <Lock size={14} />
                    الكل لا يرى غيري (الأدمن فقط)
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1, minWidth: 150, padding: '8px 12px', fontSize: '0.8rem' }}
                    onClick={() => handleBulkPreset('all_open')}
                    disabled={Boolean(savingId)}
                  >
                    <Users size={14} />
                    الكل يرى الجميع
                  </button>
                </div>
              </div>

              {users.map((u) => {
                const vis = getVisibilitySummary(u);
                const isEditing = editingUserId === u.id;
                const otherChoices = users.filter((x) => x.id !== u.id && !x.disabled);

                return (
                  <div key={u.id} className="vis-user-card">
                    <div className="vis-user-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <div className="avatar sm" style={{ background: u.avatarColor }}>
                          {u.displayName.slice(0, 2)}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong>{u.displayName}</strong>
                            {u.role === 'admin' && (
                              <span className="badge">
                                <Shield size={11} />
                                أدمن
                              </span>
                            )}
                            {u.disabled && <span className="badge danger">موقوف</span>}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', direction: 'ltr' }}>
                              @{u.username}
                            </span>
                            {u.role !== 'admin' && (
                              <>
                                <span className={`badge ${vis.cls}`} style={{ fontSize: '0.7rem', padding: '1px 7px' }}>
                                  {vis.label}
                                </span>
                                {u.hiddenFromOthers && (
                                  <span className="badge neutral" style={{ fontSize: '0.7rem', padding: '1px 7px' }}>
                                    مخفي عن الباقين
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {u.role !== 'admin' && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <button
                            type="button"
                            className={`btn ${isEditing ? 'btn-primary' : 'btn-secondary'}`}
                            style={{ padding: '6px 10px', fontSize: '0.78rem' }}
                            onClick={() => openVisibilityEditor(u)}
                          >
                            {u.visibilityMode === 'custom' ? <EyeOff size={14} /> : <Eye size={14} />}
                            الظهور
                          </button>
                          <button
                            type="button"
                            className={`btn ${u.disabled ? 'btn-secondary' : 'btn-ghost'}`}
                            style={{ padding: '6px 10px', fontSize: '0.78rem' }}
                            onClick={() => handleToggleUser(u)}
                            title={u.disabled ? 'تفعيل الحساب' : 'إيقاف الحساب'}
                          >
                            {u.disabled ? <CheckCircle2 size={15} /> : <Ban size={15} color="var(--danger)" />}
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing && (
                      <div className="vis-editor">
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, marginBottom: 6 }}>
                          من يظهر لـ «{u.displayName}»؟
                        </div>
                        <div className="vis-mode-pills">
                          <button
                            type="button"
                            className={`vis-mode-btn ${draftMode === 'all' ? 'active' : ''}`}
                            onClick={() => handleDraftModeChange('all')}
                          >
                            يرى الجميع
                          </button>
                          <button
                            type="button"
                            className={`vis-mode-btn ${draftMode === 'admin_only' ? 'active' : ''}`}
                            onClick={() => handleDraftModeChange('admin_only')}
                          >
                            لا يرى غيري (الأدمن فقط)
                          </button>
                          <button
                            type="button"
                            className={`vis-mode-btn ${draftMode === 'custom' ? 'active' : ''}`}
                            onClick={() => handleDraftModeChange('custom')}
                          >
                            أشخاص محددون
                          </button>
                        </div>

                        {draftMode === 'custom' && (
                          <div className="vis-checklist">
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                              اختر الأشخاص المسموح بظهورهم عند {u.displayName}:
                            </div>
                            {otherChoices.map((target) => {
                              const checked = draftVisibleIds.includes(target.id);
                              return (
                                <label key={target.id} className="vis-check-item">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleTargetUser(target.id)}
                                  />
                                  <span>
                                    {target.displayName}{' '}
                                    <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                                      (@{target.username}{target.role === 'admin' ? ' • أدمن' : ''})
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        <label className="vis-checkbox-row" style={{ marginTop: 8 }}>
                          <input
                            type="checkbox"
                            checked={draftHidden}
                            onChange={(e) => setDraftHidden(e.target.checked)}
                          />
                          <span>إخفاء «{u.displayName}» أيضاً عن باقي الأعضاء الآخرين</span>
                        </label>

                        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ flex: 1, padding: '8px 12px', fontSize: '0.82rem' }}
                            onClick={() => handleSaveVisibility(u)}
                            disabled={savingId === u.id}
                          >
                            <Check size={15} />
                            {savingId === u.id ? 'جارٍ الحفظ...' : 'حفظ صلاحية الظهور'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '8px 12px', fontSize: '0.82rem' }}
                            onClick={() => setEditingUserId(null)}
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
