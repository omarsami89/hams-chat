import { io } from 'socket.io-client';
import { getStoredToken } from './api.js';

let socketInstance = null;

export function connectSocket() {
  const token = getStoredToken();
  if (!token) return null;

  if (socketInstance) {
    socketInstance.disconnect();
  }

  socketInstance = io('/', {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000
  });

  return socketInstance;
}

export function getSocket() {
  return socketInstance;
}

export function disconnectSocket() {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
