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
  Link2
} from 'lucide-react';
import { api } from '../services/api.js';

export default function AdminInvitesModal({ rooms, onClose }) {
  const [tab, setTab] = useState('invites');
  const [invites, setInvites] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Create invite form
  const [note, setNote] = useState('');
  const [expiresInHours, setExpiresInHours] = useState(24);
  const [maxUses, setMaxUses] = useState(1);
  const [autoRoomId, setAutoRoomId] = useState('');

  // Latest generated invite + QR
  const [createdInvite, setCreatedInvite] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedId, setCopiedId] = useState('');

  const groupRooms = rooms.filter((r) => r.type === 'group');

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

  async function handleCreateInvite(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await api.createInvite({
        note,
        expiresInHours: Number(expiresInHours),
        maxUses: Number(maxUses),
        autoRoomId: autoRoomId || null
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
            لوحة الأدمن — الدعوات والأعضاء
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
              الأعضاء المسجّلون ({users.length})
            </button>
          </div>

          {error && <div className="alert error">{error}</div>}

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
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong style={{ fontSize: '0.9rem' }}>{inv.note || 'دعوة خاصة'}</strong>
                          <span className={`badge ${st.cls}`}>{st.label}</span>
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {users.map((u) => (
                <div key={u.id} className="list-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div className="avatar sm" style={{ background: u.avatarColor }}>
                      {u.displayName.slice(0, 2)}
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <strong>{u.displayName}</strong>
                        {u.role === 'admin' && (
                          <span className="badge">
                            <Shield size={11} />
                            أدمن
                          </span>
                        )}
                        {u.disabled && <span className="badge danger">موقوف</span>}
                      </div>
                      <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)', direction: 'ltr', textAlign: 'right' }}>
                        @{u.username}
                      </div>
                    </div>
                  </div>

                  {u.role !== 'admin' && (
                    <button
                      type="button"
                      className={`btn ${u.disabled ? 'btn-secondary' : 'btn-ghost'}`}
                      style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                      onClick={() => handleToggleUser(u)}
                    >
                      {u.disabled ? <CheckCircle2 size={15} /> : <Ban size={15} color="var(--danger)" />}
                      {u.disabled ? 'تفعيل' : 'إيقاف'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
