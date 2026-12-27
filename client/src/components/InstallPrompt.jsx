import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, Share } from 'lucide-react';

export default function InstallPrompt({ compact = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(() => window.__hamsInstallPrompt || null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const ua = navigator.userAgent || '';
  const isNativeAndroidApp = /HamsAndroidApp/i.test(ua);
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isAndroid = /android/i.test(ua);

  useEffect(() => {
    const standalone =
      isNativeAndroidApp ||
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    setIsStandalone(standalone);
    if (standalone) return;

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
  }, [isNativeAndroidApp]);

  if (isStandalone || dismissed) return null;

  async function handleInstallClick() {
    // On Android, trigger direct native APK download when Chrome's PWA prompt isn't available
    const promptEv = deferredPrompt || window.__hamsInstallPrompt;
    if (promptEv && !isAndroid) {
      promptEv.prompt();
      const choice = await promptEv.userChoice;
      if (choice?.outcome === 'accepted') {
        window.__hamsInstallPrompt = null;
        setDeferredPrompt(null);
      }
      return;
    }
    if (isAndroid) {
      window.location.href = '/Hams.apk?v=1.0.1';
      return;
    }
    setShowGuide(true);
  }

  return (
    <>
      <div className="install-banner" style={compact ? { borderRadius: 12, border: '1px solid var(--border-subtle)' } : undefined}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <Smartphone size={15} style={{ flexShrink: 0 }} />
          <span>{isAndroid ? 'حمّل تطبيق «همس» للأندرويد (APK)' : 'ثبّت «همس» كتطبيق على جهازك'}</span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {isAndroid ? (
            <a
              id="btn-download-apk"
              href="/Hams.apk?v=1.0.1"
              download="Hams.apk"
              className="btn btn-primary"
              style={{ padding: '5px 11px', fontSize: '0.78rem', textDecoration: 'none' }}
            >
              <Download size={14} />
              تحميل APK
            </a>
          ) : (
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
          )}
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
                تثبيت تطبيق «همس»
              </h3>
              <button type="button" className="icon-btn" onClick={() => setShowGuide(false)} aria-label="إغلاق">
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ fontSize: '0.9rem', lineHeight: 1.7 }}>
              {isIos ? (
                <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li>افتح الرابط <strong>https://n8napp.space</strong> في متصفح <strong>Safari</strong>.</li>
                  <li>
                    اضغط زر <strong>المشاركة</strong> <Share size={14} style={{ verticalAlign: 'middle' }} /> أسفل الشاشة.
                  </li>
                  <li>اختر <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)</strong> ثم <strong>إضافة</strong>.</li>
                </ol>
              ) : (
                <>
                  <a
                    href="/Hams.apk?v=1.0.1"
                    download="Hams.apk"
                    className="btn btn-primary"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={17} />
                    تحميل تطبيق الأندرويد المباشر (Hams.apk)
                  </a>
                  <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    على <strong>أندرويد (HONOR / Samsung / Xiaomi):</strong> حمّل ملف <code>Hams.apk</code> واضغط عليه للتثبيت المباشر كتطبيق كامل.
                    <br />
                    على <strong>آيفون (Safari):</strong> اضغط زر المشاركة ← إضافة إلى الشاشة الرئيسية.
                  </p>
                </>
              )}

              <button type="button" className="btn btn-secondary" onClick={() => setShowGuide(false)}>
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
