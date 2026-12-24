import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, Share } from 'lucide-react';

export default function InstallPrompt({ compact = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(() => window.__hamsInstallPrompt || null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [swReady, setSwReady] = useState(false);

  const ua = navigator.userAgent || '';
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isAndroid = /android/i.test(ua);
  const isInAppBrowser = /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line|Snapchat|wv\)/i.test(ua);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
    setIsStandalone(standalone);
    if (standalone) return;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(() => setSwReady(true)).catch(() => {});
    }

    if (window.__hamsInstallPrompt) {
      setDeferredPrompt(window.__hamsInstallPrompt);
    }

    const onReady = () => setDeferredPrompt(window.__hamsInstallPrompt || null);
    const onInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('hams:install-ready', onReady);
    window.addEventListener('hams:installed', onInstalled);
    return () => {
      window.removeEventListener('hams:install-ready', onReady);
      window.removeEventListener('hams:installed', onInstalled);
    };
  }, []);

  if (isStandalone || dismissed) return null;

  async function handleInstallClick() {
    const promptEv = deferredPrompt || window.__hamsInstallPrompt;
    if (promptEv) {
      promptEv.prompt();
      const choice = await promptEv.userChoice;
      if (choice?.outcome === 'accepted') {
        window.__hamsInstallPrompt = null;
        setDeferredPrompt(null);
      }
      return;
    }
    setShowGuide(true);
  }

  return (
    <>
      <div className="install-banner" style={compact ? { borderRadius: 12, border: '1px solid var(--border-subtle)' } : undefined}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <Smartphone size={15} style={{ flexShrink: 0 }} />
          <span>ثبّت «همس» كتطبيق على هاتفك</span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            id="btn-install-pwa"
            type="button"
            className="btn btn-primary"
            style={{ padding: '5px 11px', fontSize: '0.78rem' }}
            onClick={handleInstallClick}
          >
            <Download size={14} />
            تثبيت
          </button>
          {!compact && (
            <button type="button" onClick={() => setDismissed(true)} aria-label="إغلاق">
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {showGuide && (
        <div className="modal-backdrop" onClick={() => setShowGuide(false)}>
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                <Smartphone size={18} color="var(--accent)" />
                تثبيت تطبيق «همس» على هاتفك
              </h3>
              <button type="button" className="icon-btn" onClick={() => setShowGuide(false)} aria-label="إغلاق">
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ fontSize: '0.9rem', lineHeight: 1.7 }}>
              {isInAppBrowser && (
                <div className="alert error">
                  أنت داخل متصفح داخلي (مثل واتساب أو تليغرام) وهو لا يدعم تثبيت التطبيقات. اضغط القائمة واختر <strong>«الفتح في Chrome»</strong> أولاً.
                </div>
              )}

              {isIos ? (
                <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li>افتح الرابط <strong>https://n8napp.space</strong> في متصفح <strong>Safari</strong> (الوضع العادي وليس الخاص).</li>
                  <li>
                    اضغط زر <strong>المشاركة</strong> <Share size={14} style={{ verticalAlign: 'middle' }} /> أسفل الشاشة.
                  </li>
                  <li>مرّر للأسفل واختر <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)</strong> ثم <strong>إضافة</strong>.</li>
                </ol>
              ) : isAndroid ? (
                <>
                  <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <li>افتح <strong>https://n8napp.space</strong> في نافذة <strong>Chrome عادية</strong> (وليس التصفح الخفي Incognito أو داخل واتساب).</li>
                    <li>اضغط النقاط الثلاث <strong>(⋮)</strong> أعلى يمين/يسار المتصفح.</li>
                    <li>اختر <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home screen)</strong> ثم اختر <strong>«تثبيت» (Install)</strong>.</li>
                  </ol>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', background: 'var(--bg-surface-subtle)', padding: '8px 10px', borderRadius: 8 }}>
                    حالة الجاهزية: HTTPS {window.isSecureContext ? '✅' : '❌'} • محرك التطبيق (SW) {swReady ? '✅' : '⏳'}
                    <br />
                    ملاحظة: إذا كنت قد أضفت اختصاراً سابقاً أو رفضت إشعار Chrome من قبل، استخدم قائمة <strong>(⋮) ← إضافة إلى الشاشة الرئيسية ← تثبيت</strong> مباشرة.
                  </div>
                </>
              ) : (
                <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li>على <strong>أندرويد (Chrome):</strong> قائمة <strong>(⋮)</strong> ← <strong>إضافة إلى الشاشة الرئيسية ← تثبيت</strong>.</li>
                  <li>على <strong>آيفون (Safari):</strong> زر <strong>المشاركة</strong> ← <strong>إضافة إلى الشاشة الرئيسية</strong>.</li>
                  <li>على <strong>الكمبيوتر (Chrome/Edge):</strong> أيقونة التثبيت في شريط العنوان.</li>
                </ol>
              )}

              <button type="button" className="btn btn-primary" onClick={() => setShowGuide(false)}>
                فهمت، حسناً
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
