const TOKEN_KEY = 'hams_auth_token';

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
    body: options.body instanceof FormData
      ? options.body
      : options.body !== undefined
        ? JSON.stringify(options.body)
        : undefined
  });

  if (!res.ok) {
    let msg = 'حدث خطأ غير متوقع في الاتصال';
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-JSON body
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  if (options.responseType === 'arrayBuffer') {
    return res.arrayBuffer();
  }
  return res.json();
}

export const api = {
  // Auth & Bootstrap
  getStatus: () => request('/auth/status'),
  bootstrapAdmin: (payload) => request('/auth/bootstrap', { method: 'POST', body: payload }),
  checkInvite: (code) => request(`/auth/invite/${encodeURIComponent(code)}`),
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  getMe: () => request('/auth/me'),
  updateKeyBackup: (payload) => request('/auth/key-backup', { method: 'PUT', body: payload }),

  // Passkeys (WebAuthn)
  passkeyRegisterOptions: () => request('/auth/passkey/register-options', { method: 'POST' }),
  passkeyRegisterVerify: (payload) => request('/auth/passkey/register-verify', { method: 'POST', body: payload }),
  passkeyLoginOptions: (username) => request('/auth/passkey/login-options', { method: 'POST', body: { username } }),
  passkeyLoginVerify: (payload) => request('/auth/passkey/login-verify', { method: 'POST', body: payload }),
  deletePasskey: (id) => request(`/auth/passkey/${id}`, { method: 'DELETE' }),

  // Admin Invites & Users
  getInvites: () => request('/admin/invites'),
  createInvite: (payload) => request('/admin/invites', { method: 'POST', body: payload }),
  revokeInvite: (id) => request(`/admin/invites/${id}`, { method: 'DELETE' }),
  getAdminUsers: () => request('/admin/users'),
  updateAdminUser: (id, payload) => request(`/admin/users/${id}`, { method: 'PATCH', body: payload }),
  updateUserVisibility: (id, payload) => request(`/admin/users/${id}/visibility`, { method: 'PUT', body: payload }),
  applyVisibilityPreset: (preset) => request('/admin/visibility/preset', { method: 'POST', body: { preset } }),

  // Directory & Rooms
  getUsers: () => request('/users'),
  getRooms: () => request('/rooms'),
  createRoom: (payload) => request('/rooms', { method: 'POST', body: payload }),
  addRoomMember: (roomId, payload) => request(`/rooms/${roomId}/members`, { method: 'POST', body: payload }),
  updateRoomKeys: (roomId, payload) => request(`/rooms/${roomId}/keys`, { method: 'PUT', body: payload }),
  removeRoomMember: (roomId, userId, wrappedKeys) =>
    request(`/rooms/${roomId}/members/${userId}`, { method: 'DELETE', body: { wrappedKeys } }),

  // Encrypted Messages & Files
  getMessages: (roomId) => request(`/rooms/${roomId}/messages`),
  sendMessage: (roomId, payload) => request(`/rooms/${roomId}/messages`, { method: 'POST', body: payload }),
  uploadEncryptedFile: (roomId, blob) => {
    const form = new FormData();
    form.append('file', blob, 'encrypted.bin');
    return request(`/rooms/${roomId}/files`, { method: 'POST', body: form });
  },
  downloadEncryptedFile: (fileId) => request(`/files/${fileId}`, { responseType: 'arrayBuffer' }),

  // Calls & Push
  getCallToken: (roomId) => request(`/calls/${roomId}/token`, { method: 'POST' }),
  ringRoom: (roomId, type) => request(`/calls/${roomId}/ring`, { method: 'POST', body: { type } }),
  leaveCall: (roomId) => request(`/calls/${roomId}/leave`, { method: 'POST' }),
  subscribePush: (subscription) => request('/push/subscribe', { method: 'POST', body: { subscription } }),
  unsubscribePush: (endpoint) => request('/push/unsubscribe', { method: 'POST', body: { endpoint } })
};
