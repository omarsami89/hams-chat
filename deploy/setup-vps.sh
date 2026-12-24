#!/usr/bin/env bash
set -euo pipefail

echo "=============================================="
echo "  إعداد وتشغيل «همس» على Hostinger VPS"
echo "=============================================="

if ! command -v docker >/dev/null 2>&1; then
  echo "[1/5] تثبيت Docker..."
  curl -fsSL https://get.docker.com | sh
fi

read -rp "أدخل دومين الشات (مثلاً chat.yourdomain.com): " CHAT_DOMAIN
read -rp "أدخل دومين المكالمات (مثلاً call.yourdomain.com): " CALL_DOMAIN
read -rp "أدخل دومين TURN (مثلاً turn.yourdomain.com): " TURN_DOMAIN
read -rp "أدخل بريدك الإلكتروني لشهادات SSL (Let's Encrypt): " ADMIN_EMAIL

VPS_PUBLIC_IP=$(curl -4 -fsSL https://ifconfig.me || curl -4 -fsSL https://api.ipify.org)
echo "تم اكتشاف عنوان IP للسيرفر: ${VPS_PUBLIC_IP}"

POSTGRES_PASSWORD=$(openssl rand -hex 20)
JWT_SECRET=$(openssl rand -hex 32)
ADMIN_BOOTSTRAP_TOKEN=$(openssl rand -hex 12)
LIVEKIT_API_KEY="hams_$(openssl rand -hex 4)"
LIVEKIT_API_SECRET=$(openssl rand -hex 24)

cat > .env <<EOF
CHAT_DOMAIN=${CHAT_DOMAIN}
CALL_DOMAIN=${CALL_DOMAIN}
TURN_DOMAIN=${TURN_DOMAIN}
ADMIN_EMAIL=${ADMIN_EMAIL}
VPS_PUBLIC_IP=${VPS_PUBLIC_IP}
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
JWT_SECRET=${JWT_SECRET}
ADMIN_BOOTSTRAP_TOKEN=${ADMIN_BOOTSTRAP_TOKEN}
LIVEKIT_API_KEY=${LIVEKIT_API_KEY}
LIVEKIT_API_SECRET=${LIVEKIT_API_SECRET}
EOF

echo "[2/5] توليد ملفات إعداد Nginx SNI و LiveKit..."
sed "s|__TURN_DOMAIN__|${TURN_DOMAIN}|g" deploy/nginx-sni.conf.template > deploy/nginx-sni.conf
sed \
  -e "s|__VPS_PUBLIC_IP__|${VPS_PUBLIC_IP}|g" \
  -e "s|__TURN_DOMAIN__|${TURN_DOMAIN}|g" \
  -e "s|__LIVEKIT_API_KEY__|${LIVEKIT_API_KEY}|g" \
  -e "s|__LIVEKIT_API_SECRET__|${LIVEKIT_API_SECRET}|g" \
  deploy/livekit.yaml.template > deploy/livekit.yaml

echo "[3/5] فتح المنافذ اللازمة في الجدار الناري (UFW)..."
if command -v ufw >/dev/null 2>&1; then
  ufw allow 80/tcp || true
  ufw allow 443/tcp || true
  ufw allow 7881/tcp || true
  ufw allow 3478/udp || true
  ufw allow 50000:50200/udp || true
fi

echo "[4/5] تشغيل Caddy أولاً لإصدار شهادات SSL..."
docker compose up -d caddy nginx-sni
sleep 12

echo "[5/5] بناء وتشغيل كامل خدمات همس + LiveKit E2EE..."
docker compose up -d --build

echo ""
echo "=============================================="
echo "  تم تشغيل «همس» بنجاح!"
echo "=============================================="
echo "رابط التطبيق:           https://${CHAT_DOMAIN}"
echo "رمز تهيئة الأدمن الأول: ${ADMIN_BOOTSTRAP_TOKEN}"
echo ""
echo "افتح https://${CHAT_DOMAIN} الآن وأدخل رمز التهيئة لإنشاء حساب الأدمن."
