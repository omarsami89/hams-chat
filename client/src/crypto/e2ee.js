/**
 * Hams End-to-End Encryption Engine (Web Crypto API)
 *
 * Security model:
 * - Each user generates an ECDH P-256 identity keypair inside the browser.
 * - Private keys live exclusively in IndexedDB and are NEVER sent to the server in plaintext.
 * - Optional encrypted backup vault uses PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM.
 * - Each room (1-to-1 or Group) has a random 256-bit AES-GCM Room Key.
 * - The Room Key is wrapped individually for every member via ECDH + HKDF-SHA256 + AES-256-GCM.
 * - Every text message, file, and voice note is encrypted client-side with a fresh 96-bit IV.
 * - LiveKit E2EE call keys are derived from the Room Key via HKDF-SHA256 so even the media SFU cannot decrypt audio/video.
 */

const DB_NAME = 'hams-e2ee-vault';
const STORE_NAME = 'identity_keys';
const TEXT_ENC = new TextEncoder();
const TEXT_DEC = new TextDecoder();

// --- Base64 helpers ---
export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < arr.length; i += chunkSize) {
    bin += String.fromCharCode(...arr.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

// --- IndexedDB local vault for private keys ---
function openVaultDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveIdentityLocally(userId, privateKeyJwk, publicKeyJwk) {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({ privateKeyJwk, publicKeyJwk }, userId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadIdentityLocally(userId) {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(userId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearIdentityLocally(userId) {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(userId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Identity key generation & import ---
export async function generateIdentityKeyPair() {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  return {
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicKeyJwk,
    privateKeyJwk
  };
}

export async function importPrivateIdentityKey(privateKeyJwk) {
  return crypto.subtle.importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits', 'deriveKey']
  );
}

export async function importPublicIdentityKey(publicKeyJwk) {
  return crypto.subtle.importKey(
    'jwk',
    publicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
}

// --- Recovery Passphrase Encrypted Vault Backup ---
export function generateRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const groups = [];
  for (let g = 0; g < 4; g++) {
    let chunk = '';
    for (let i = 0; i < 4; i++) {
      chunk += alphabet[bytes[g * 4 + i] % alphabet.length];
    }
    groups.push(chunk);
  }
  return `HAMS-${groups.join('-')}`;
}

async function deriveBackupKey(passphrase, saltBytes, iterations = 310000) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    TEXT_ENC.encode(passphrase.trim()),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function createEncryptedKeyBackup(privateKeyJwk, publicKeyJwk, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 310000;
  const wrapKey = await deriveBackupKey(passphrase, salt, iterations);
  const plaintext = TEXT_ENC.encode(JSON.stringify({ privateKeyJwk, publicKeyJwk }));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, plaintext);
  return {
    version: 1,
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(encrypted)
  };
}

export async function restoreEncryptedKeyBackup(keyBackup, passphrase) {
  const salt = base64ToBytes(keyBackup.salt);
  const iv = base64ToBytes(keyBackup.iv);
  const ciphertext = base64ToBytes(keyBackup.ciphertext);
  const wrapKey = await deriveBackupKey(passphrase, salt, keyBackup.iterations || 310000);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrapKey, ciphertext);
  return JSON.parse(TEXT_DEC.decode(decrypted));
}

// --- Room Key Generation & Per-Member E2EE Wrapping ---
export async function generateRoomKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

async function deriveSharedWrapKey(myPrivateKey, peerPublicKeyJwk) {
  const peerPub = await importPublicIdentityKey(peerPublicKeyJwk);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPub },
    myPrivateKey,
    256
  );
  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: TEXT_ENC.encode('hams-e2ee-salt-v1'),
      info: TEXT_ENC.encode('hams-room-key-wrap-v1')
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapRoomKeyForMember(roomKey, myPrivateKey, myPublicKeyJwk, memberPublicKeyJwk, keyVersion = 1) {
  const rawRoomKey = await crypto.subtle.exportKey('raw', roomKey);
  const wrapKey = await deriveSharedWrapKey(myPrivateKey, memberPublicKeyJwk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, rawRoomKey);
  return {
    ciphertext: bytesToBase64(encrypted),
    iv: bytesToBase64(iv),
    senderPublicKey: myPublicKeyJwk,
    keyVersion
  };
}

export async function unwrapRoomKey(wrappedKeyObj, myPrivateKey) {
  const wrapKey = await deriveSharedWrapKey(myPrivateKey, wrappedKeyObj.senderPublicKey);
  const rawRoomKey = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(wrappedKeyObj.iv) },
    wrapKey,
    base64ToBytes(wrappedKeyObj.ciphertext)
  );
  return crypto.subtle.importKey('raw', rawRoomKey, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

// --- Message Encryption / Decryption ---
export async function encryptMessagePayload(roomKey, payloadObj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = TEXT_ENC.encode(JSON.stringify(payloadObj));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, roomKey, plaintext);
  return {
    ciphertext: bytesToBase64(encrypted),
    iv: bytesToBase64(iv)
  };
}

export async function decryptMessagePayload(roomKey, ciphertextB64, ivB64) {
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
    roomKey,
    base64ToBytes(ciphertextB64)
  );
  return JSON.parse(TEXT_DEC.decode(decrypted));
}

// --- File & Voice Note Blob Encryption ---
export async function encryptFileBuffer(arrayBuffer) {
  const fileKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, fileKey, arrayBuffer);
  const rawFileKey = await crypto.subtle.exportKey('raw', fileKey);
  return {
    encryptedBlob: new Blob([encrypted], { type: 'application/octet-stream' }),
    fileKey: bytesToBase64(rawFileKey),
    fileIv: bytesToBase64(iv)
  };
}

export async function decryptFileBuffer(encryptedArrayBuffer, fileKeyB64, fileIvB64, mimeType) {
  const fileKey = await crypto.subtle.importKey(
    'raw',
    base64ToBytes(fileKeyB64),
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(fileIvB64) },
    fileKey,
    encryptedArrayBuffer
  );
  return new Blob([decrypted], { type: mimeType || 'application/octet-stream' });
}

// --- LiveKit E2EE Call Key Derivation (Server never sees this key) ---
export async function deriveCallE2eeKey(roomKey, roomId) {
  const rawRoomKey = await crypto.subtle.exportKey('raw', roomKey);
  const hkdfBase = await crypto.subtle.importKey('raw', rawRoomKey, 'HKDF', false, ['deriveBits']);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: TEXT_ENC.encode(`hams-call-${roomId}`),
      info: TEXT_ENC.encode('hams-livekit-e2ee-media-v1')
    },
    hkdfBase,
    256
  );
  return bytesToBase64(derivedBits);
}

// --- Safety Number / Identity Fingerprint Verification ---
export async function computeSafetyNumber(pubKeyA, pubKeyB) {
  const canonical = [pubKeyA, pubKeyB]
    .map((k) => `${k.x || ''}:${k.y || ''}`)
    .sort()
    .join('|');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', TEXT_ENC.encode(canonical)));
  const groups = [];
  for (let i = 0; i < 6; i++) {
    const val = ((digest[i * 4] << 16) | (digest[i * 4 + 1] << 8) | digest[i * 4 + 2]) % 100000;
    groups.push(String(val).padStart(5, '0'));
  }
  return groups.join(' ');
}
