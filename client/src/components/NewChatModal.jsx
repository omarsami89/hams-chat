import React, { useState } from 'react';
import { X, MessageSquarePlus, Users, Lock, Check } from 'lucide-react';
import { api } from '../services/api.js';
import { generateRoomKey, importPrivateIdentityKey, wrapRoomKeyForMember } from '../crypto/e2ee.js';

export default function NewChatModal({ currentUser, identity, users, onCreated, onClose }) {
  const [tab, setTab] = useState('dm');
  const [groupName, setGroupName] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const otherUsers = users.filter((u) => u.id !== currentUser.id);

  function toggleUser(uid) {
    setSelectedIds((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  }

  async function startDm(targetUser) {
    setLoading(true);
    setError('');
    try {
      const myPriv = await importPrivateIdentityKey(identity.privateKeyJwk);
      const roomKey = await generateRoomKey();
      const wrappedKeys = {
        [currentUser.id]: await wrapRoomKeyForMember(roomKey, myPriv, identity.publicKeyJwk, identity.publicKeyJwk, 1),
        [targetUser.id]: await wrapRoomKeyForMember(roomKey, myPriv, identity.publicKeyJwk, targetUser.publicKey, 1)
      };
      const res = await api.createRoom({
        type: 'dm',
        memberIds: [targetUser.id],
        wrappedKeys
      });
      onCreated(res.roomId);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function createGroup(e) {
    e.preventDefault();
    if (!groupName.trim() || selectedIds.length === 0) {
      setError('أدخل اسم المجموعة واختر عضواً واحداً على الأقل');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const myPriv = await importPrivateIdentityKey(identity.privateKeyJwk);
      const roomKey = await generateRoomKey();
      const wrappedKeys = {
        [currentUser.id]: await wrapRoomKeyForMember(roomKey, myPriv, identity.publicKeyJwk, identity.publicKeyJwk, 1)
      };
      for (const uid of selectedIds) {
        const u = otherUsers.find((x) => x.id === uid);
        if (u) {
          wrappedKeys[uid] = await wrapRoomKeyForMember(roomKey, myPriv, identity.publicKeyJwk, u.publicKey, 1);
        }
      }
      const res = await api.createRoom({
        type: 'group',
        name: groupName.trim(),
        memberIds: selectedIds,
        wrappedKeys
      });
      onCreated(res.roomId);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>
            <MessageSquarePlus size={19} color="var(--accent)" />
            محادثة مشفّرة جديدة
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="tabs">
            <button type="button" className={`tab-btn ${tab === 'dm' ? 'active' : ''}`} onClick={() => setTab('dm')}>
              محادثة فردية
            </button>
            <button type="button" className={`tab-btn ${tab === 'group' ? 'active' : ''}`} onClick={() => setTab('group')}>
              مجموعة مشفّرة
            </button>
          </div>

          {error && <div className="alert error">{error}</div>}

          {otherUsers.length === 0 ? (
            <div className="alert info">
              لا يوجد أعضاء آخرون بعد. {currentUser.role === 'admin' ? 'أنشئ رابط دعوة من لوحة الأدمن لإضافة أصدقائك أو عائلتك!' : ''}
            </div>
          ) : tab === 'dm' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {otherUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="list-card"
                  style={{ width: '100%', textAlign: 'right' }}
                  onClick={() => startDm(u)}
                  disabled={loading}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div className="avatar sm" style={{ background: u.avatarColor }}>
                      {u.displayName.slice(0, 2)}
                      {u.online && <span className="online-dot" />}
                    </div>
                    <div>
                      <span className={`status-name-pill ${u.online ? 'online' : 'offline'}`} style={{ fontSize: '0.88rem' }}>
                        {u.displayName}
                      </span>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', direction: 'ltr', textAlign: 'right', marginTop: 2 }}>
                        @{u.username}
                      </div>
                    </div>
                  </div>
                  <span className="badge">
                    <Lock size={12} />
                    محادثة
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <form className="auth-form" onSubmit={createGroup}>
              <div className="field-group">
                <label className="field-label" htmlFor="group-name">
                  اسم المجموعة
                </label>
                <input
                  id="group-name"
                  className="input"
                  placeholder="مثلاً: مجموعة العائلة"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <span className="field-label">اختر الأعضاء ({selectedIds.length} محدد)</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                  {otherUsers.map((u) => {
                    const checked = selectedIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        className="list-card"
                        style={{
                          width: '100%',
                          textAlign: 'right',
                          borderColor: checked ? 'var(--accent)' : undefined,
                          background: checked ? 'var(--accent-soft)' : undefined
                        }}
                        onClick={() => toggleUser(u.id)}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div className="avatar sm" style={{ background: u.avatarColor }}>
                            {u.displayName.slice(0, 2)}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600 }}>{u.displayName}</div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>@{u.username}</div>
                          </div>
                        </div>
                        {checked && <Check size={18} color="var(--accent)" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button id="btn-create-group" className="btn btn-primary" type="submit" disabled={loading}>
                <Users size={17} />
                {loading ? 'جارٍ توليد مفتاح المجموعة المشفّر...' : 'إنشاء المجموعة المشفّرة'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
