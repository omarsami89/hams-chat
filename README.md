# همس (Hams) — تطبيق PWA للمحادثات والمكالمات المشفّرة بالكامل (E2EE)

تطبيق ويب متقدم (**PWA**) مخصص بالكامل للاستضافة الذاتية على **Hostinger VPS**:
- **تشفير كامل من طرف إلى طرف (E2EE)** للرسائل النصية، الصور، الملفات، والرسائل الصوتية (Web Crypto API: `ECDH P-256` + `HKDF-SHA256` + `AES-256-GCM`).
- **مكالمات صوتية ومرئية فردية وجماعية مشفّرة بالكامل** عبر **LiveKit E2EE** (`ExternalE2EEKeyProvider` بمفتاح مشتق من مفتاح الغرفة المشفّر — السيرفر لا يستطيع فك الصوت أو الفيديو).
- **مقاومة قيود الشبكات الصارمة:** خادم `TURN over TLS` يعمل على **المنفذ 443** إلى جانب الشات والمكالمات عبر توجيه **Nginx TLS SNI**.
- **تطبيق خاص بنظام الدعوات فقط (Invite-Only):** لوحة أدمن لتوليد روابط دعوة صالحة لاستخدام واحد مع **QR Code** ومدة صلاحية وإضافة تلقائية للمجموعات.
- **هوية آمنة واسترداد مشفّر:** دعم الدخول بالبصمة / Face ID (**Passkeys / WebAuthn**) + نسخة احتياطية مشفّرة لمفتاح هويتك محمية برمز استرداد (`PBKDF2-SHA256`).

---

## التشغيل السريع على Hostinger VPS

### 1. إعداد سجلات DNS في لوحة الدومين
أنشئ 3 سجلات من نوع `A` تشير جميعها إلى عنوان الـ IP العام لسيرفر Hostinger VPS:
- `chat.yourdomain.com` → `VPS_IP`
- `call.yourdomain.com` → `VPS_IP`
- `turn.yourdomain.com` → `VPS_IP`

### 2. التأكد من فتح المنافذ في Hostinger Firewall (hPanel → VPS → Firewall)
- `80` TCP (لشهادات SSL التلقائية)
- `443` TCP (للموقع + WebSocket + TURN/TLS)
- `7881` TCP (LiveKit WebRTC TCP)
- `3478` UDP (STUN/TURN)
- `50000-50200` UDP (وسائط الصوت والفيديو)

### 3. رفع المشروع وتشغيل سكربت الإعداد
```bash
# انسخ مجلد hams إلى الـ VPS ثم:
cd hams
chmod +x deploy/setup-vps.sh
./deploy/setup-vps.sh
```
سيقوم السكربت تلقائياً بـ:
1. تثبيت Docker إن لم يكن مثبتاً.
2. توليد جميع كلمات المرور ومفاتيح `JWT` و `LiveKit` و `ADMIN_BOOTSTRAP_TOKEN`.
3. إصدار شهادات HTTPS تلقائياً عبر **Caddy / Let's Encrypt**.
4. تشغيل التطبيق وقاعدة البيانات و LiveKit مع `TURN/TLS:443`.

---

## التشغيل المحلي للتطوير والاختبار
```bash
# 1. تشغيل السيرفر (يستخدم SQLite تلقائياً محلياً)
cd server && npm install && npm run dev

# 2. تشغيل الواجهة في نافذة أخرى
cd client && npm install && npm run dev
```
ثم افتح `http://localhost:5173`.
