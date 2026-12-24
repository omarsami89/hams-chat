import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Phone, Video, PhoneOff } from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './services/api.js';
import { connectSocket, disconnectSocket, getSocket } from './services/socket.js';
import {
  base64ToBytes,
  decryptMessagePayload,
  encryptMessagePayload,
  importPrivateIdentityKey,
  loadIdentityLocally,
  unwrapRoomKey,
  wrapRoomKeyForMember
} from './crypto/e2ee.js';
import AuthView from './components/AuthView.jsx';
import Sidebar from './components/Sidebar.jsx';
import ChatArea from './components/ChatArea.jsx';
import CallModal from './components/CallModal.jsx';
import AdminInvitesModal from './components/AdminInvitesModal.jsx';
import NewChatModal from './components/NewChatModal.jsx';
import VerifyModal from './components/VerifyModal.jsx';

function parseInviteCodeFromUrl() {
  const match = window.location.pathname.match(/^\/invite\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('hams_theme') || 'light');
  const [status, setStatus] = useState(null);
  const [inviteCode] = useState(() => parseInviteCodeFromUrl());

  const [user, setUser] = useState(null);
  const [identity, setIdentity] = useState(null);
  const [bootLoading, setBootLoading] = useState(true);

  const [users, setUsers] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [messagesByRoom, setMessagesByRoom] = useState({});
  const [decryptedPreviews, setDecryptedPreviews] = useState({});
  const [typingByRoom, setTypingByRoom] = useState({});

  const [showAdmin, setShowAdmin] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [verifyState, setVerifyState] = useState(null); // { mode: 'verify'|'security', room?, peerUser? }
  const [activeCall, setActiveCall] = useState(null); // { room, type }
  const [incomingCall, setIncomingCall] = useState(null);
  const [pushEnabled, setPushEnabled] = useState(false);

  // Cache unwrapped AES-GCM CryptoKeys in memory per roomId
  const roomKeysRef = useRef(new Map());
  const privateKeyRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('hams_theme', theme);
  }, [theme]);

  // Initial status & session restore
  useEffect(() => {
    async function boot() {
      try {
        const st = await api.getStatus();
        setStatus(st);
        const token = getStoredToken();
        if (token && !inviteCode) {
          const meRes = await api.getMe();
          const localId = await loadIdentityLocally(meRes.user.id);
          if (localId) {
            setUser(meRes.user);
            setIdentity(localId);
          } else {
            // Force recovery flow on AuthView if token exists without local keys
            setStoredToken(null);
          }
        }
      } catch {
        setStoredToken(null);
      } finally {
        setBootLoading(false);
      }
    }
    boot();
  }, [inviteCode]);

  const ensureRoomKey = useCallback(async (room) => {
    if (!room?.wrappedKey || !privateKeyRef.current) return null;
    const cached = roomKeysRef.current.get(room.id);
    if (cached && cached.keyVersion === room.wrappedKey.keyVersion) {
      return cached.key;
    }
    try {
      const key = await unwrapRoomKey(room.wrappedKey, privateKeyRef.current);
      roomKeysRef.current.set(room.id, { key, keyVersion: room.wrappedKey.keyVersion });
      return key;
    } catch {
      return null;
    }
  }, []);

  const decryptMsg = useCallback(async (roomId, rawMsg) => {
    const entry = roomKeysRef.current.get(roomId);
    if (!entry?.key) return { ...rawMsg, decryptError: true };
    try {
      const payload = await decryptMessagePayload(entry.key, rawMsg.ciphertext, rawMsg.iv);
      return { ...rawMsg, payload, decryptError: false };
    } catch {
      return { ...rawMsg, decryptError: true };
    }
  }, []);

  const loadRoomsAndUsers = useCallback(async () => {
    const [roomsRes, usersRes] = await Promise.all([api.getRooms(), api.getUsers()]);
    setUsers(usersRes.users);
    setRooms(roomsRes.rooms);

    const previews = {};
    for (const r of roomsRes.rooms) {
      const key = await ensureRoomKey(r);
      if (key && r.lastMessage) {
        try {
          const p = await decryptMessagePayload(key, r.lastMessage.ciphertext, r.lastMessage.iv);
          previews[r.id] = p.text || (p.voice ? 'رسالة صوتية مشفّرة' : p.file ? `ملف: ${p.file.fileName}` : 'رسالة مشفّرة');
        } catch {
          previews[r.id] = 'رسالة مشفّرة';
        }
      }
      // If any member joined a group via invite without a wrapped key yet, wrap & share it automatically
      if (key && r.type === 'group' && privateKeyRef.current && identity?.publicKeyJwk) {
        const missingMembers = r.members.filter((m) => !m.hasKey);
        if (missingMembers.length > 0) {
          const wrappedKeys = {};
          for (const m of missingMembers) {
            wrappedKeys[m.id] = await wrapRoomKeyForMember(
              key,
              privateKeyRef.current,
              identity.publicKeyJwk,
              m.publicKey,
              r.keyVersion
            );
          }
          api.updateRoomKeys(r.id, { wrappedKeys }).catch(() => {});
        }
      }
    }
    setDecryptedPreviews((prev) => ({ ...prev, ...previews }));
  }, [ensureRoomKey, identity]);

  // Load private CryptoKey & start Socket.io once authenticated
  useEffect(() => {
    if (!user || !identity) return;
    let active = true;

    async function initSession() {
      privateKeyRef.current = await importPrivateIdentityKey(identity.privateKeyJwk);
      if (!active) return;

      await loadRoomsAndUsers();
      const socket = connectSocket();
      if (!socket) return;

      socket.on('message:new', async (rawMsg) => {
        const dec = await decryptMsg(rawMsg.roomId, rawMsg);
        setMessagesByRoom((prev) => {
          const existing = prev[rawMsg.roomId] || [];
          if (existing.some((x) => x.id === rawMsg.id)) return prev;
          return { ...prev, [rawMsg.roomId]: [...existing, dec] };
        });
        const previewText =
          dec.payload?.text ||
          (dec.payload?.voice ? 'رسالة صوتية مشفّرة' : dec.payload?.file ? `ملف: ${dec.payload.file.fileName}` : 'رسالة مشفّرة');
        setDecryptedPreviews((prev) => ({ ...prev, [rawMsg.roomId]: previewText }));
        setRooms((prev) => {
          const idx = prev.findIndex((r) => r.id === rawMsg.roomId);
          if (idx === -1) return prev;
          const updated = { ...prev[idx], updatedAt: rawMsg.createdAt, lastMessage: rawMsg };
          return [updated, ...prev.filter((_, i) => i !== idx)];
        });
      });

      socket.on('room:created', ({ roomId }) => {
        socket.emit('room:join', { roomId });
        loadRoomsAndUsers();
      });

      socket.on('room:updated', () => loadRoomsAndUsers());
      socket.on('room:key_updated', () => loadRoomsAndUsers());
      socket.on('user:joined', () => loadRoomsAndUsers());

      socket.on('room:member_needs_key', async ({ roomId, userId, publicKey }) => {
        const cached = roomKeysRef.current.get(roomId);
        if (cached?.key && privateKeyRef.current) {
          const wk = await wrapRoomKeyForMember(
            cached.key,
            privateKeyRef.current,
            identity.publicKeyJwk,
            publicKey,
            cached.keyVersion
          );
          await api.updateRoomKeys(roomId, { wrappedKeys: { [userId]: wk } }).catch(() => {});
          loadRoomsAndUsers();
        }
      });

      socket.on('presence:update', ({ userId, online, lastSeenAt }) => {
        setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, online, lastSeenAt: lastSeenAt || u.lastSeenAt } : u)));
        setRooms((prev) =>
          prev.map((r) => ({
            ...r,
            members: r.members.map((m) => (m.id === userId ? { ...m, online, lastSeenAt: lastSeenAt || m.lastSeenAt } : m))
          }))
        );
      });

      socket.on('typing:update', ({ roomId, userId, displayName, typing }) => {
        if (userId === user.id) return;
        setTypingByRoom((prev) => {
          const map = { ...(prev[roomId] || {}) };
          if (typing) map[userId] = displayName;
          else delete map[userId];
          return { ...prev, [roomId]: map };
        });
      });

      socket.on('call:incoming', (payload) => {
        setIncomingCall(payload);
        setRooms((prev) =>
          prev.map((r) => (r.id === payload.call.roomId ? { ...r, activeCall: payload.call } : r))
        );
      });

      socket.on('call:updated', ({ call }) => {
        setRooms((prev) => prev.map((r) => (r.id === call.roomId ? { ...r, activeCall: call } : r)));
      });

      socket.on('call:ended', ({ roomId }) => {
        setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, activeCall: null } : r)));
        setIncomingCall((cur) => (cur?.call?.roomId === roomId ? null : cur));
      });
    }

    initSession();

    // Check push permission
    if ('Notification' in window && Notification.permission === 'granted') {
      setPushEnabled(true);
    }

    return () => {
      active = false;
      disconnectSocket();
    };
  }, [user, identity, loadRoomsAndUsers, decryptMsg]);

  // Fetch & decrypt messages when selecting a room
  useEffect(() => {
    if (!selectedRoomId) return;
    const room = rooms.find((r) => r.id === selectedRoomId);
    if (!room) return;

    let cancelled = false;
    async function loadMessages() {
      await ensureRoomKey(room);
      const res = await api.getMessages(selectedRoomId);
      if (cancelled) return;
      const decrypted = await Promise.all(res.messages.map((m) => decryptMsg(selectedRoomId, m)));
      if (!cancelled) {
        setMessagesByRoom((prev) => ({ ...prev, [selectedRoomId]: decrypted }));
      }
    }
    loadMessages();
    return () => {
      cancelled = true;
    };
  }, [selectedRoomId, rooms.length, ensureRoomKey, decryptMsg]);

  async function handleSendMessage(roomId, payloadObj, msgType = 'text') {
    const entry = roomKeysRef.current.get(roomId);
    if (!entry?.key) throw new Error('مفتاح التشفير غير جاهز');
    const { ciphertext, iv } = await encryptMessagePayload(entry.key, payloadObj);
    await api.sendMessage(roomId, {
      ciphertext,
      iv,
      keyVersion: entry.keyVersion,
      msgType
    });
  }

  async function handleEnablePush() {
    try {
      if (!status?.vapidPublicKey || !('serviceWorker' in navigator)) return;
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64ToBytes(status.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/'))
      });
      await api.subscribePush(sub.toJSON());
      setPushEnabled(true);
    } catch {
      alert('تفعيل الإشعارات يتطلب HTTPS وتثبيت التطبيق على الشاشة الرئيسية في iOS.');
    }
  }

  function handleLogout() {
    disconnectSocket();
    setStoredToken(null);
    setUser(null);
    setIdentity(null);
    setRooms([]);
    setSelectedRoomId(null);
    roomKeysRef.current.clear();
  }

  if (bootLoading) {
    return (
      <div className="auth-page">
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>جارٍ تشغيل همس...</div>
      </div>
    );
  }

  if (!user || !identity) {
    return (
      <AuthView
        status={status}
        inviteCode={inviteCode}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onAuthenticated={({ user: authedUser, identity: authedIdentity }) => {
          setUser(authedUser);
          setIdentity(authedIdentity);
        }}
      />
    );
  }

  const selectedRoom = rooms.find((r) => r.id === selectedRoomId) || null;
  const activeTyping = Object.values(typingByRoom[selectedRoomId] || {});

  return (
    <>
      <div className={`app-shell ${selectedRoom ? 'room-open' : ''}`}>
        <Sidebar
          user={user}
          rooms={rooms}
          selectedRoomId={selectedRoomId}
          decryptedPreviews={decryptedPreviews}
          theme={theme}
          pushEnabled={pushEnabled}
          onSelectRoom={(id) => setSelectedRoomId(id)}
          onOpenNewChat={() => setShowNewChat(true)}
          onOpenAdmin={() => setShowAdmin(true)}
          onOpenSecurity={() => setVerifyState({ mode: 'security' })}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onEnablePush={handleEnablePush}
          onLogout={handleLogout}
        />

        <ChatArea
          user={user}
          room={selectedRoom}
          messages={messagesByRoom[selectedRoomId] || []}
          typingNames={activeTyping}
          hasRoomKey={Boolean(selectedRoom && roomKeysRef.current.has(selectedRoom.id))}
          onBack={() => setSelectedRoomId(null)}
          onSendMessage={handleSendMessage}
          onStartCall={(r, type) => setActiveCall({ room: r, type })}
          onJoinCall={(r, type) => setActiveCall({ room: r, type })}
          onOpenVerify={(r, peerUser) => setVerifyState({ mode: 'verify', room: r, peerUser })}
          onTypingChange={(roomId, isTyping) => {
            getSocket()?.emit(isTyping ? 'typing:start' : 'typing:stop', { roomId });
          }}
        />
      </div>

      {/* Incoming Call Ring Overlay */}
      {incomingCall && !activeCall && (
        <div className="incoming-call-card" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="avatar" style={{ background: incomingCall.caller?.avatarColor || '#0f5c4d' }}>
              {(incomingCall.caller?.displayName || 'م').slice(0, 2)}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{incomingCall.roomName}</div>
              <div style={{ fontSize: '0.8rem', opacity: 0.8 }}>
                مكالمة {incomingCall.call.type === 'video' ? 'فيديو' : 'صوتية'} مشفّرة واردة...
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="call-ctrl-btn"
              style={{ width: 42, height: 42, background: 'var(--success)' }}
              onClick={() => {
                const targetRoom = rooms.find((r) => r.id === incomingCall.call.roomId);
                if (targetRoom) {
                  setSelectedRoomId(targetRoom.id);
                  setActiveCall({ room: targetRoom, type: incomingCall.call.type });
                }
                setIncomingCall(null);
              }}
              title="قبول"
            >
              {incomingCall.call.type === 'video' ? <Video size={18} /> : <Phone size={18} />}
            </button>
            <button
              type="button"
              className="call-ctrl-btn end"
              style={{ width: 42, height: 42 }}
              onClick={() => {
                getSocket()?.emit('call:decline', { roomId: incomingCall.call.roomId });
                setIncomingCall(null);
              }}
              title="رفض"
            >
              <PhoneOff size={18} />
            </button>
          </div>
        </div>
      )}

      {/* Active Call Stage */}
      {activeCall && roomKeysRef.current.get(activeCall.room.id)?.key && (
        <CallModal
          room={activeCall.room}
          callType={activeCall.type}
          currentUser={user}
          roomKey={roomKeysRef.current.get(activeCall.room.id).key}
          onClose={() => setActiveCall(null)}
        />
      )}

      {/* Admin Panel Modal */}
      {showAdmin && <AdminInvitesModal rooms={rooms} onClose={() => setShowAdmin(false)} />}

      {/* New Chat / Group Modal */}
      {showNewChat && (
        <NewChatModal
          currentUser={user}
          identity={identity}
          users={users}
          onCreated={async (roomId) => {
            await loadRoomsAndUsers();
            setSelectedRoomId(roomId);
          }}
          onClose={() => setShowNewChat(false)}
        />
      )}

      {/* Security & Safety Number Modal */}
      {verifyState && (
        <VerifyModal
          mode={verifyState.mode}
          currentUser={user}
          identity={identity}
          room={verifyState.room}
          peerUser={verifyState.peerUser}
          onClose={() => setVerifyState(null)}
        />
      )}
    </>
  );
}
