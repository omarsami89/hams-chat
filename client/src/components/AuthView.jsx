import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Fingerprint,
  Lock,
  UserPlus,
  LogIn,
  Moon,
  Sun,
  Eye,
  EyeOff
} from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { api, setStoredToken } from '../services/api.js';
import {
  createEncryptedKeyBackup,
  generateIdentityKeyPair,
  loadIdentityLocally,
  restoreEncryptedKeyBackup,
  saveIdentityLocally
} from '../crypto/e2ee.js';
import InstallPrompt from './InstallPrompt.jsx';

export default function AuthView({ status, inviteCode, theme, onToggleTheme, onAuthenticated }) {
  const isBootstrap = status && !status.initialized;
  const [mode, setMode] = useState(inviteCode ? 'register' : isBootstrap ? 'bootstrap' : 'login');

  const [inviteInfo, setInviteInfo] = useState(null);
  const [inviteError, setInviteError] = useState('');

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [bootstrapToken, setBootstrapToken] = useState('');

  // Fallback unlock flow (only shown on a new device if automatic password unlock fails, e.g. Passkey login or legacy recovery key)
  const [pendingSession, setPendingSession] = useState(null);
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [showUnlockPass, setShowUnlockPass] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isBootstrap) {
      setMode('bootstrap');
    } else if (inviteCode) {
      setMode('register');
      api
        .checkInvite(inviteCode)
        .then((data) => {
          setInviteInfo(data);
          setInviteError('');
        })
        .catch((err) => {
          setInviteInfo(null);
          setInviteError(err.message);
        });
    }
  }, [isBootstrap, inviteCode]);

  async function finalizeAuth(token, user, localIdentity = null, enteredPassword = '') {
    setStoredToken(token);
    const identity = localIdentity || (await loadIdentityLocally(user.id));
    if (identity) {
      onAuthenticated({ user, identity });
      return;
    }

    // New device: automatically decrypt key backup using the user's password (zero extra codes!)
    if (user.keyBackup && enteredPassword) {
      try {
        const restored = await restoreEncryptedKeyBackup(user.keyBackup, enteredPassword);
        await saveIdentityLocally(user.id, restored.privateKeyJwk, restored.publicKeyJwk);
        onAuthenticated({ user, identity: restored });
        return;
      } catch {
        // Backup was protected by a different passphrase/legacy recovery key — show manual unlock screen
      }
    }

    if (user.keyBackup) {
      setPendingSession({ token, user });
      return;
    }

    // Fallback: generate fresh local identity
    const fresh = await generateIdentityKeyPair();
    await saveIdentityLocally(user.id, fresh.privateKeyJwk, fresh.publicKeyJwk);
    onAuthenticated({
      user,
      identity: { privateKeyJwk: fresh.privateKeyJwk, publicKeyJwk: fresh.publicKeyJwk }
    });
  }

  async function handleBootstrap(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const kp = await generateIdentityKeyPair();
      const keyBackup = await createEncryptedKeyBackup(kp.privateKeyJwk, kp.publicKeyJwk, password);
      keyBackup.mode = 'password';
      const { token, user } = await api.bootstrapAdmin({
        username,
        displayName,
        password,
        bootstrapToken: bootstrapToken || undefined,
        publicKey: kp.publicKeyJwk,
        keyBackup
      });
      await saveIdentityLocally(user.id, kp.privateKeyJwk, kp.publicKeyJwk);
      await finalizeAuth(token, user, { privateKeyJwk: kp.privateKeyJwk, publicKeyJwk: kp.publicKeyJwk }, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const kp = await generateIdentityKeyPair();
      const keyBackup = await createEncryptedKeyBackup(kp.privateKeyJwk, kp.publicKeyJwk, password);
      keyBackup.mode = 'password';
      const { token, user } = await api.register({
        inviteCode,
        username,
        displayName,
        password,
        publicKey: kp.publicKeyJwk,
        keyBackup
      });
      await saveIdentityLocally(user.id, kp.privateKeyJwk, kp.publicKeyJwk);
      window.history.replaceState({}, '', '/');
      await finalizeAuth(token, user, { privateKeyJwk: kp.privateKeyJwk, publicKeyJwk: kp.publicKeyJwk }, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token, user } = await api.login({ username, password });
      await finalizeAuth(token, user, null, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handlePasskeyLogin() {
    if (!username.trim()) {
      setError('أدخل اسم المستخدم أولاً ثم اضغط الدخول بالبصمة');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const { options, userId } = await api.passkeyLoginOptions(username.trim());
      const assertion = await startAuthentication({ optionsJSON: options });
      const { token, user } = await api.passkeyLoginVerify({ userId, response: assertion });
      await finalizeAuth(token, user);
    } catch (err) {
      setError(err.message || 'تم إلغاء أو فشل التحقق بالبصمة');
    } finally {
      setLoading(false);
    }
  }

  async function handleUnlockBackup(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const restored = await restoreEncryptedKeyBackup(pendingSession.user.keyBackup, unlockPassphrase);
      await saveIdentityLocally(pendingSession.user.id, restored.privateKeyJwk, restored.publicKeyJwk);
      onAuthenticated({ user: pendingSession.user, identity: restored });
    } catch {
      setError('كلمة المرور أو مفتاح الاسترداد غير صحيح. تأكد من كتابته بدقة.');
    } finally {
      setLoading(false);
    }
  }

  if (pendingSession) {
    return (
      <main className="auth-page">
        <section className="auth-card">
          <div className="auth-brand">
            <img src="/icon-192.png" alt="همس" />
            <div>
              <h1>استعادة رسائلك المشفّرة</h1>
              <p>هذا جهاز جديد — أدخل كلمة مرور حسابك (أو مفتاح الاسترداد القديم) لفك التشفير محلياً</p>
            </div>
          </div>

          {error && <div className="alert error">{error}</div>}

          <form className="auth-form" onSubmit={handleUnlockBackup}>
            <div className="field-group">
              <label className="field-label" htmlFor="unlock-pass">
                كلمة المرور أو مفتاح الاسترداد
              </label>
              <div className="password-wrap">
                <input
                  id="unlock-pass"
                  type={showUnlockPass ? 'text' : 'password'}
                  className="input ltr-input"
                  placeholder="••••••••"
                  value={unlockPassphrase}
                  onChange={(e) => setUnlockPassphrase(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowUnlockPass((v) => !v)}
                  aria-label={showUnlockPass ? 'إخفاء' : 'إظهار'}
                >
                  {showUnlockPass ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
            <button id="btn-unlock-vault" className="btn btn-primary" type="submit" disabled={loading}>
              <KeyRound size={18} />
              {loading ? 'جارٍ فك التشفير محلياً...' : 'استعادة المفاتيح والدخول'}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="auth-brand">
            <img src="/icon-192.png" alt="شعار همس" />
            <div>
              <h1>همس</h1>
              <p>محادثات ومكالمات خاصة ومشفّرة بالكامل</p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>

        <InstallPrompt compact />

        {mode === 'bootstrap' && (
          <div className="alert info">
            <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>إعداد حساب الأدمن الأول:</strong> بمجرد إنشاء هذا الحساب، سيُغلق التسجيل العام ولن ينضم أحد إلا برابط دعوة منك.
            </div>
          </div>
        )}

        {mode === 'register' && inviteInfo && (
          <div className="alert info">
            <UserPlus size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              دعاك <strong>{inviteInfo.inviterName}</strong> للانضمام إلى همس
              {inviteInfo.autoRoomName ? ` (مع إضافة تلقائية لمجموعة "${inviteInfo.autoRoomName}")` : ''}.
            </div>
          </div>
        )}

        {mode === 'register' && inviteError && <div className="alert error">{inviteError}</div>}
        {error && <div className="alert error">{error}</div>}

        {mode === 'login' && (
          <form className="auth-form" onSubmit={handleLogin}>
            <div className="field-group">
              <label className="field-label" htmlFor="login-username">
                اسم المستخدم
              </label>
              <input
                id="login-username"
                className="input ltr-input"
                placeholder="username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="login-password">
                كلمة المرور
              </label>
              <div className="password-wrap">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input ltr-input"
                  placeholder="••••••••"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <button id="btn-login" className="btn btn-primary" type="submit" disabled={loading}>
              <LogIn size={18} />
              {loading ? 'جارٍ تسجيل الدخول...' : 'تسجيل الدخول'}
            </button>

            <button
              id="btn-passkey-login"
              type="button"
              className="btn btn-secondary"
              onClick={handlePasskeyLogin}
              disabled={loading}
            >
              <Fingerprint size={18} />
              الدخول بالبصمة / Face ID (Passkey)
            </button>
          </form>
        )}

        {(mode === 'bootstrap' || (mode === 'register' && !inviteError)) && (
          <form className="auth-form" onSubmit={mode === 'bootstrap' ? handleBootstrap : handleRegister}>
            {mode === 'bootstrap' && status?.requiresBootstrapToken && (
              <div className="field-group">
                <label className="field-label" htmlFor="bootstrap-token">
                  رمز التهيئة الأولية
                </label>
                <input
                  id="bootstrap-token"
                  className="input ltr-input"
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="field-group">
              <label className="field-label" htmlFor="reg-display">
                الاسم الظاهر
              </label>
              <input
                id="reg-display"
                className="input"
                placeholder="مثلاً: أحمد"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reg-username">
                اسم المستخدم (حروف إنجليزية وأرقام)
              </label>
              <input
                id="reg-username"
                className="input ltr-input"
                placeholder="ahmad"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reg-password">
                كلمة المرور (8 أحرف على الأقل)
              </label>
              <div className="password-wrap">
                <input
                  id="reg-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input ltr-input"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                تُستخدم كلمة مرورك تلقائياً لتشفير هويتك واستعادة رسائلك على أي جهاز جديد — لا حاجة لحفظ رموز إضافية.
              </span>
            </div>

            <button id="btn-submit-register" className="btn btn-primary" type="submit" disabled={loading}>
              <Lock size={18} />
              {loading
                ? 'جارٍ إعداد التشفير وإنشاء الحساب...'
                : mode === 'bootstrap'
                  ? 'إنشاء حساب الأدمن وبدء همس'
                  : 'إنشاء الحساب والانضمام'}
            </button>
          </form>
        )}

        <div className="auth-footer">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={15} color="var(--accent)" />
            تشفير كامل E2EE تلقائي داخل جهازك
          </span>
          {mode === 'register' && !isBootstrap && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setMode('login');
                window.history.replaceState({}, '', '/');
              }}
            >
              لديك حساب؟ دخول
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
