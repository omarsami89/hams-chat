import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) return;

    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos) {
      setShowIosTip(true);
    }

    const handler = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (dismissed || (!deferredPrompt && !showIosTip)) return null;

  async function install() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  }

  return (
    <div className="install-banner">
      {deferredPrompt ? (
        <>
          <span>ثبّت «همس» كتطبيق على جهازك</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-primary" style={{ padding: '4px 10px', fontSize: '0.78rem' }} onClick={install}>
              <Download size={14} />
              تثبيت
            </button>
            <button type="button" onClick={() => setDismissed(true)} aria-label="إغلاق">
              <X size={15} />
            </button>
          </div>
        </>
      ) : (
        <>
          <span>لتثبيت همس على آيفون وتفعيل الإشعارات: اضغط «مشاركة» ثم «إضافة إلى الشاشة الرئيسية».</span>
          <button type="button" onClick={() => setDismissed(true)} aria-label="إغلاق">
            <X size={15} />
          </button>
        </>
      )}
    </div>
  );
}
