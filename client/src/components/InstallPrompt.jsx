import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, Share } from 'lucide-react';

export default function InstallPrompt({ compact = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(() => window.__hamsInstallPrompt || null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const ua = navigator.userAgent || '';
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isAndroid = /android/i.test(ua);
  const isInAppBrowser = /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line|Snapchat/i.test(ua);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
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
                  يبدو أنك فتحت الرابط داخل متصفح تطبيق (مثل واتساب أو تليغرام). اضغط على القائمة واختر <strong>«الفتح في المتصفح» (Open in Chrome / Safari)</strong> أولاً!
                </div>
              )}

              {isIos ? (
                <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li>افتح الرابط <strong>https://n8napp.space</strong> في متصفح <strong>Safari</strong>.</li>
                  <li>
                    اضغط زر <strong>المشاركة</strong> <Share size={14} style={{ verticalAlign: 'middle' }} /> أسفل الشاشة.
                  </li>
                  <li>مرّر للأسفل واختر <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)</strong>.</li>
                  <li>اضغط <strong>«إضافة» (Add)</strong> — سيظهر تطبيق <strong>همس</strong> بأيقونته على شاشتك!</li>
                </ol>
              ) : isAndroid ? (
                <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li>تأكد أنك فتحت الرابط في متصفح <strong>Google Chrome</strong> (وليس داخل واتساب).</li>
                  <li>اضغط على النقاط الثلاث <strong>(⋮)</strong> أعلى المتصفح.</li>
                  <li>اختر <strong>«تثبيت التطبيق» (Install app)</strong> أو <strong>«الإضافة إلى الشاشة الرئيسية» (Add to Home screen)</strong>.</li>
                  <li>اضغط <strong>«تثبيت»</strong> ليظهر تطبيق <strong>همس</strong> مثل أي تطبيق أصلي!</li>
                </ol>
              ) : (
                <ol style={{ margin: 0, paddingRight: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li>على <strong>أندرويد (Chrome):</strong> اضغط قائمة <strong>(⋮)</strong> ← <strong>«تثبيت التطبيق»</strong>.</li>
                  <li>على <strong>آيفون (Safari):</strong> اضغط زر <strong>المشاركة</strong> ← <strong>«إضافة إلى الشاشة الرئيسية»</strong>.</li>
                  <li>على <strong>الكمبيوتر (Chrome/Edge):</strong> اضغط أيقونة التثبيت في شريط العنوان.</li>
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
