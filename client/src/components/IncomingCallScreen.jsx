import React, { useEffect } from 'react';
import { Phone, Video, PhoneOff, Lock, Users } from 'lucide-react';
import { startIncomingRing, stopAllTones } from '../services/ringtone.js';

export default function IncomingCallScreen({ incomingCall, onAccept, onDecline }) {
  useEffect(() => {
    startIncomingRing();
    return () => stopAllTones();
  }, [incomingCall?.call?.callId]);

  if (!incomingCall) return null;

  const isVideo = incomingCall.call?.type === 'video';
  const isGroup = incomingCall.roomType === 'group';
  const callerName = incomingCall.roomName || incomingCall.caller?.displayName || 'مكالمة واردة';
  const initials = callerName.slice(0, 2);

  return (
    <div className="incoming-fullscreen" role="alertdialog" aria-modal="true" aria-label="مكالمة مشفّرة واردة">
      <div className="incoming-top-badge">
        <Lock size={14} />
        <span>
          {isVideo ? 'مكالمة فيديو مشفّرة بالكامل (E2EE)' : 'مكالمة صوتية مشفّرة بالكامل (E2EE)'}
        </span>
      </div>

      <div className="incoming-center">
        <div className="incoming-avatar-stage">
          <span className="ring-wave wave-1" />
          <span className="ring-wave wave-2" />
          <div
            className="incoming-avatar"
            style={{ background: incomingCall.caller?.avatarColor || '#0f5c4d' }}
          >
            {isGroup ? <Users size={44} /> : initials}
          </div>
        </div>

        <h2 className="incoming-caller-name">{callerName}</h2>
        <p className="incoming-caller-sub">
          {isGroup
            ? `${incomingCall.caller?.displayName || 'عضو'} يتصل بالمجموعة الآن...`
            : isVideo
              ? 'مكالمة فيديو واردة عبر همس...'
              : 'مكالمة صوتية واردة عبر همس...'}
        </p>
      </div>

      <div className="incoming-actions">
        <div className="incoming-action-col">
          <button
            id="btn-decline-incoming"
            type="button"
            className="incoming-circle-btn decline"
            onClick={() => {
              stopAllTones();
              onDecline();
            }}
            aria-label="رفض المكالمة"
          >
            <PhoneOff size={30} />
          </button>
          <span>رفض</span>
        </div>

        <div className="incoming-action-col">
          <button
            id="btn-accept-incoming"
            type="button"
            className="incoming-circle-btn accept"
            onClick={() => {
              stopAllTones();
              onAccept();
            }}
            aria-label="قبول المكالمة"
          >
            {isVideo ? <Video size={30} /> : <Phone size={30} />}
          </button>
          <span>ردّ</span>
        </div>
      </div>
    </div>
  );
}
