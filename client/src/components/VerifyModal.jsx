import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ShieldCheck, Fingerprint, KeyRound, Trash2, X, Copy, Check } from 'lucide-react';
import { startRegistration } from '@simplewebauthn/browser';
import { api } from '../services/api.js';
import {
  computeSafetyNumber,
  createEncryptedKeyBackup,
  generateRecoveryCode
} from '../crypto/e2ee.js';

export default function VerifyModal({ mode, currentUser, identity, peerUser, room, onClose }) {
  const [safetyNumber, setSafetyNumber] = useState('');
  const [safetyQr, setSafetyQr] = useState('');

  // Security settings state
  const [passkeys, setPasskeys] = useState([]);
  const [newRecovery, setNewRecovery] = useState('');
  const [copied, setCopied] = useState(false);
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

  async function handleRotateBackup() {
    setError('');
    setStatusMsg('');
    setLoading(true);
    try {
      const code = generateRecoveryCode();
      const keyBackup = await createEncryptedKeyBackup(identity.privateKeyJwk, identity.publicKeyJwk, code);
      await api.updateKeyBackup({ keyBackup });
      setNewRecovery(code);
      setStatusMsg('تم تحديث النسخة الاحتياطية المشفّرة لمفاتيحك. احفظ الرمز الجديد الآن!');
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
            {mode === 'verify' ? 'التحقق من التشفير والهوية (E2EE)' : 'الأمان والبصمة ومفتاح الاسترداد'}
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

              <div className="field-group">
                <span className="field-label">النسخة الاحتياطية المشفّرة لمفتاح هويتك</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleRotateBackup}
                  disabled={loading}
                >
                  <KeyRound size={16} />
                  توليد مفتاح استرداد جديد وتحديث النسخة المشفّرة
                </button>
                {newRecovery && (
                  <div className="recovery-box">
                    <div className="recovery-code">{newRecovery}</div>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        navigator.clipboard?.writeText(newRecovery);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                    >
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                      {copied ? 'تم النسخ' : 'نسخ مفتاح الاسترداد'}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
