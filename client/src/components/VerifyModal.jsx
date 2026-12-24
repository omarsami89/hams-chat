import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ShieldCheck, Fingerprint, KeyRound, Trash2, X, Eye, EyeOff } from 'lucide-react';
import { startRegistration } from '@simplewebauthn/browser';
import { api } from '../services/api.js';
import { computeSafetyNumber, createEncryptedKeyBackup } from '../crypto/e2ee.js';

export default function VerifyModal({ mode, currentUser, identity, peerUser, room, onClose }) {
  const [safetyNumber, setSafetyNumber] = useState('');
  const [safetyQr, setSafetyQr] = useState('');

  // Security settings state
  const [passkeys, setPasskeys] = useState([]);
  const [backupPassword, setBackupPassword] = useState('');
  const [showBackupPass, setShowBackupPass] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (mode === 'verify' && peerUser && identity?.publicKeyJwk) {
      computeSafetyNumber(identity.publicKeyJwk, peerUser.publicKey).then(async (num) => {
        setSafetyNumber(num);
        const qr = await QRCode.toDataURL(`hams-verify:${num}`, {
          width: 190,
          margin: 1,
          color: { dark: '#0b2e28', light: '#ffffff' }
        });
        setSafetyQr(qr);
      });
    }
    if (mode === 'security') {
      api.getMe().then((res) => setPasskeys(res.passkeys || [])).catch(() => {});
    }
  }, [mode, peerUser, identity]);

  async function handleAddPasskey() {
    setError('');
    setStatusMsg('');
    setLoading(true);
    try {
      const options = await api.passkeyRegisterOptions();
      const attResp = await startRegistration({ optionsJSON: options });
      const deviceName = /iphone|ipad/i.test(navigator.userAgent)
        ? 'جهاز iPhone/iPad'
        : /android/i.test(navigator.userAgent)
          ? 'جهاز Android'
          : 'متصفح الكمبيوتر';
      await api.passkeyRegisterVerify({ response: attResp, deviceName });
      const me = await api.getMe();
      setPasskeys(me.passkeys || []);
      setStatusMsg('تم تفعيل الدخول بالبصمة / Face ID بنجاح!');
    } catch (err) {
      setError(err.message || 'تعذر إضافة البصمة على هذا المتصفح');
    } finally {
      setLoading(false);
    }
  }

  async function handleDeletePasskey(id) {
    await api.deletePasskey(id);
    setPasskeys((prev) => prev.filter((p) => p.id !== id));
  }

  async function handleSyncBackupPassword(e) {
    e.preventDefault();
    if (backupPassword.length < 8) {
      setError('يرجى إدخال كلمة مرور لا تقل عن 8 أحرف');
      return;
    }
    setError('');
    setStatusMsg('');
    setLoading(true);
    try {
      const keyBackup = await createEncryptedKeyBackup(identity.privateKeyJwk, identity.publicKeyJwk, backupPassword);
      keyBackup.mode = 'password';
      await api.updateKeyBackup({ keyBackup });
      setBackupPassword('');
      setStatusMsg('تم ربط النسخة الاحتياطية المشفّرة لمفاتيحك بكلمة مرورك بنجاح! ستستعيد محادثاتك تلقائياً عند الدخول من أي جهاز جديد.');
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
            <ShieldCheck size={19} color="var(--accent)" />
            {mode === 'verify' ? 'التحقق من التشفير والهوية (E2EE)' : 'الأمان والبصمة (Passkeys)'}
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="alert error">{error}</div>}
          {statusMsg && <div className="alert info">{statusMsg}</div>}

          {mode === 'verify' && peerUser && (
            <>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                قارن <strong>رقم الأمان</strong> هذا مع <strong>{peerUser.displayName}</strong> (أو امسح الـ QR Code). إذا تطابق الرقم على الجهازين، فالمحادثة والمكالمات محمية 100% من طرف إلى طرف ولا يمكن لأحد حتى السيرفر التنصت عليها.
              </p>
              <div className="invite-qr-box">
                {safetyQr && <img src={safetyQr} alt="QR رقم الأمان" />}
                <div className="safety-grid">{safetyNumber}</div>
              </div>
            </>
          )}

          {mode === 'verify' && !peerUser && room && (
            <>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                هذه المجموعة مشفّرة بالكامل بمفتاح <strong>AES-256-GCM</strong> (الإصدار {room.keyVersion})، وكل عضو يمتلك نسخة مغلّفة بمفتاح هويته العام:
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {room.members.map((m) => (
                  <div key={m.id} className="list-card">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="avatar sm" style={{ background: m.avatarColor }}>
                        {m.displayName.slice(0, 2)}
                      </div>
                      <div>
                        <div style={{ fontWeight: 600 }}>{m.displayName}</div>
                        <div style={{ fontSize: '0.74rem', fontFamily: 'monospace', color: 'var(--text-muted)', direction: 'ltr' }}>
                          {m.keyFingerprint?.slice(0, 16)}
                        </div>
                      </div>
                    </div>
                    <span className="badge">{m.hasKey ? 'مفتاح نشط' : 'بانتظار المفتاح'}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {mode === 'security' && (
            <>
              <div className="list-card">
                <div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>بصمة هويتك التشفيرية (ECDH P-256)</div>
                  <div style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.9rem', direction: 'ltr', textAlign: 'right', marginTop: 4 }}>
                    {currentUser.keyFingerprint?.match(/.{1,4}/g)?.join(' ')}
                  </div>
                </div>
                <span className="badge">نشط</span>
              </div>

              <div className="field-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="field-label">الدخول بالبصمة / Face ID (Passkeys)</span>
                  <button
                    id="btn-add-passkey"
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '7px 12px', fontSize: '0.82rem' }}
                    onClick={handleAddPasskey}
                    disabled={loading}
                  >
                    <Fingerprint size={15} />
                    تفعيل على هذا الجهاز
                  </button>
                </div>

                {passkeys.length === 0 ? (
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                    لم تُضف بصمة بعد. أضف Passkey للدخول السريع بالبصمة أو الوجه.
                  </div>
                ) : (
                  passkeys.map((pk) => (
                    <div key={pk.id} className="list-card">
                      <div>
                        <strong style={{ fontSize: '0.88rem' }}>{pk.deviceName}</strong>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          أُضيف في {new Date(pk.createdAt).toLocaleDateString('ar')}
                        </div>
                      </div>
                      <button type="button" className="icon-btn" onClick={() => handleDeletePasskey(pk.id)}>
                        <Trash2 size={16} color="var(--danger)" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <form className="field-group" onSubmit={handleSyncBackupPassword}>
                <label className="field-label" htmlFor="sync-backup-pass">
                  ربط استعادة التشفير التلقائي بكلمة مرور حسابك
                </label>
                <div className="password-wrap">
                  <input
                    id="sync-backup-pass"
                    type={showBackupPass ? 'text' : 'password'}
                    className="input ltr-input"
                    placeholder="أدخل كلمة مرور حسابك..."
                    value={backupPassword}
                    onChange={(e) => setBackupPassword(e.target.value)}
                    minLength={8}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowBackupPass((v) => !v)}
                    aria-label={showBackupPass ? 'إخفاء' : 'إظهار'}
                  >
                    {showBackupPass ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                <button type="submit" className="btn btn-secondary" disabled={loading}>
                  <KeyRound size={16} />
                  {loading ? 'جارٍ التحديث...' : 'حفظ ومزامنة النسخة المشفّرة بكلمة المرور'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
