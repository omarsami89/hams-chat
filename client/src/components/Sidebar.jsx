import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Shield,
  Sun,
  Moon,
  LogOut,
  Users,
  Lock,
  PhoneCall,
  UserPlus,
  Bell
} from 'lucide-react';
import InstallPrompt from './InstallPrompt.jsx';

export function getRoomDisplay(room, currentUserId) {
  if (room.type === 'group') {
    return {
      title: room.name || 'مجموعة مشفّرة',
      avatarText: (room.name || 'م').slice(0, 2),
      avatarColor: '#0f5c4d',
      online: room.members?.some((m) => m.id !== currentUserId && m.online)
    };
  }
  const other = room.members?.find((m) => m.id !== currentUserId) || room.members?.[0];
  return {
    title: other?.displayName || 'محادثة خاصة',
    avatarText: (other?.displayName || 'م').slice(0, 2),
    avatarColor: other?.avatarColor || '#0f766e',
    online: Boolean(other?.online),
    otherUser: other
  };
}

function formatShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
}

export default function Sidebar({
  user,
  rooms,
  selectedRoomId,
  decryptedPreviews,
  theme,
  pushEnabled,
  onSelectRoom,
  onOpenNewChat,
  onOpenAdmin,
  onOpenSecurity,
  onToggleTheme,
  onEnablePush,
  onLogout
}) {
  const [search, setSearch] = useState('');

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter((r) => {
      const disp = getRoomDisplay(r, user.id);
      return disp.title.toLowerCase().includes(q);
    });
  }, [rooms, search, user.id]);

  return (
    <aside className="sidebar" aria-label="قائمة المحادثات">
      <div className="sidebar-header">
        <div className="sidebar-brand">
          <img src="/icon-192.png" alt="همس" />
          <div>
            <div className="sidebar-brand-title">همس</div>
            <div className="sidebar-brand-sub">تشفير كامل E2EE</div>
          </div>
        </div>

        <div className="sidebar-actions">
          {user.role === 'admin' && (
            <button
              id="btn-open-admin"
              type="button"
              className="icon-btn accent"
              onClick={onOpenAdmin}
              title="إدارة الدعوات والمستخدمين"
            >
              <UserPlus size={18} />
            </button>
          )}
          <button
            id="btn-new-chat"
            type="button"
            className="icon-btn"
            onClick={onOpenNewChat}
            title="محادثة أو مجموعة جديدة"
          >
            <Plus size={19} />
          </button>
          <button
            id="btn-theme-toggle"
            type="button"
            className="icon-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </div>

      <InstallPrompt />

      <div className="sidebar-search">
        <div className="search-box">
          <Search size={16} />
          <input
            type="search"
            placeholder="ابحث في المحادثات والمجموعات..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="room-list">
        {filteredRooms.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '36px 18px', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
            <p style={{ margin: '0 0 12px' }}>لا توجد محادثات بعد</p>
            <button type="button" className="btn btn-primary" onClick={onOpenNewChat}>
              <Plus size={16} />
              ابدأ محادثة مشفّرة
            </button>
          </div>
        ) : (
          filteredRooms.map((room) => {
            const disp = getRoomDisplay(room, user.id);
            const preview = decryptedPreviews[room.id];
            const isSelected = room.id === selectedRoomId;

            return (
              <button
                key={room.id}
                type="button"
                className={`room-item ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectRoom(room.id)}
              >
                <div className="avatar" style={{ background: disp.avatarColor }}>
                  {room.type === 'group' ? <Users size={18} /> : disp.avatarText}
                  {disp.online && <span className="online-dot" />}
                </div>
                <div className="room-meta">
                  <div className="room-top">
                    <span className={`room-name status-name-pill ${disp.online ? 'online' : 'offline'}`}>{disp.title}</span>
                    {room.activeCall ? (
                      <span className="call-live-pill">
                        <PhoneCall size={11} />
                        مكالمة
                      </span>
                    ) : (
                      <span className="room-time">{formatShortTime(room.lastMessage?.createdAt || room.updatedAt)}</span>
                    )}
                  </div>
                  <div className="room-preview">
                    <Lock size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {preview || (room.lastMessage ? 'رسالة مشفّرة' : room.type === 'group' ? `${room.members.length} أعضاء` : 'ابدأ المحادثة المشفّرة')}
                    </span>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <div className="me-chip">
          <div className="avatar sm" style={{ background: user.avatarColor }}>
            {user.displayName.slice(0, 2)}
          </div>
          <div className="me-info">
            <span className="me-name">{user.displayName}</span>
            <span className="me-handle">@{user.username}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {!pushEnabled && 'Notification' in window && (
            <button type="button" className="icon-btn" onClick={onEnablePush} title="تفعيل الإشعارات">
              <Bell size={17} />
            </button>
          )}
          <button
            id="btn-open-security"
            type="button"
            className="icon-btn"
            onClick={onOpenSecurity}
            title="الأمان والبصمة (Passkey) ومفتاح التشفير"
          >
            <Shield size={17} />
          </button>
          <button id="btn-logout" type="button" className="icon-btn" onClick={onLogout} title="تسجيل الخروج">
            <LogOut size={17} />
          </button>
        </div>
      </div>
    </aside>
  );
}
