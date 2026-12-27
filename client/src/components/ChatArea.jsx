import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  Video,
  ShieldCheck,
  Send,
  Paperclip,
  Mic,
  Trash2,
  ArrowRight,
  Lock,
  FileText,
  Download,
  PhoneCall,
  Users
} from 'lucide-react';
import { api } from '../services/api.js';
import { decryptFileBuffer, encryptFileBuffer } from '../crypto/e2ee.js';
import { getRoomDisplay } from './Sidebar.jsx';

function EncryptedAttachment({ msg, isVoice }) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const meta = msg.payload?.file || msg.payload?.voice;
  const isImage = meta?.mimeType?.startsWith('image/');

  async function loadDecrypted() {
    if (!meta || loading) return;
    setLoading(true);
    setError('');
    try {
      const encBuf = await api.downloadEncryptedFile(meta.fileId);
      const plainBlob = await decryptFileBuffer(encBuf, meta.fileKey, meta.fileIv, meta.mimeType);
      const url = URL.createObjectURL(plainBlob);
      setBlobUrl(url);
    } catch {
      setError('تعذر فك تشفير الملف');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isImage || isVoice) {
      loadDecrypted();
    }
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [meta?.fileId]);

  if (!meta) return null;

  if (isVoice) {
    return (
      <div>
        {blobUrl ? (
          <audio className="msg-audio" controls src={blobUrl} preload="metadata" />
        ) : (
          <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            {error || 'جارٍ فك تشفير الرسالة الصوتية...'}
          </span>
        )}
      </div>
    );
  }

  if (isImage && blobUrl) {
    return (
      <div>
        <img className="msg-media-img" src={blobUrl} alt={meta.fileName || 'صورة مشفّرة'} />
        {msg.payload?.text && <div>{msg.payload.text}</div>}
      </div>
    );
  }

  return (
    <div className="msg-file-card">
      <FileText size={20} color="var(--accent)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '0.86rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {meta.fileName || 'ملف مشفّر'}
        </div>
        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
          {Math.max(1, Math.round((meta.size || 0) / 1024))} KB • مشفّر AES-256
        </div>
      </div>
      {blobUrl ? (
        <a
          href={blobUrl}
          download={meta.fileName || 'hams-file'}
          className="icon-btn accent"
          title="حفظ الملف"
        >
          <Download size={16} />
        </a>
      ) : (
        <button type="button" className="icon-btn accent" onClick={loadDecrypted} disabled={loading} title="فك التشفير والتحميل">
          <Download size={16} />
        </button>
      )}
    </div>
  );
}

export default function ChatArea({
  user,
  room,
  messages,
  typingNames,
  hasRoomKey,
  onBack,
  onSendMessage,
  onStartCall,
  onJoinCall,
  onOpenVerify,
  onTypingChange
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const scrollRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordChunksRef = useRef([]);
  const recordTimerRef = useRef(null);
  const recordSecondsRef = useRef(0);
  const cancelRecordRef = useRef(false);
  const typingTimeoutRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, room?.id]);

  if (!room) {
    return (
      <section className="chat-stage">
        <div className="chat-empty">
          <img src="/icon-192.png" alt="همس" />
          <h2>مرحباً بك في همس</h2>
          <p>
            كل رسائلك النصية، ملفاتك، رسائلك الصوتية، ومكالماتك الفردية والجماعية مشفّرة بالكامل من طرف إلى طرف (E2EE) — السيرفر لا يملك مفاتيح فك التشفير أبداً.
          </p>
          <span className="badge">
            <ShieldCheck size={14} />
            تشفير AES-256-GCM + ECDH P-256 + LiveKit E2EE
          </span>
        </div>
      </section>
    );
  }

  const disp = getRoomDisplay(room, user.id);

  async function handleSendText(e) {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !hasRoomKey || sending) return;
    setSending(true);
    try {
      await onSendMessage(room.id, { text: trimmed }, 'text');
      setText('');
      onTypingChange(room.id, false);
    } finally {
      setSending(false);
    }
  }

  function handleInputChange(e) {
    setText(e.target.value);
    onTypingChange(room.id, true);
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => onTypingChange(room.id, false), 2200);
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendText();
    }
  }

  async function handleFileSelect(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !hasRoomKey) return;
    setSending(true);
    try {
      const buf = await file.arrayBuffer();
      const { encryptedBlob, fileKey, fileIv } = await encryptFileBuffer(buf);
      const { fileId } = await api.uploadEncryptedFile(room.id, encryptedBlob);
      await onSendMessage(
        room.id,
        {
          file: {
            fileId,
            fileKey,
            fileIv,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size
          }
        },
        'file'
      );
    } catch (err) {
      alert(err.message || 'تعذر تشفير أو رفع الملف');
    } finally {
      setSending(false);
    }
  }

  async function startVoiceRecord() {
    if (recording || !hasRoomKey || sending) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordChunksRef.current = [];
      cancelRecordRef.current = false;
      recordSecondsRef.current = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (cancelRecordRef.current) {
          recordChunksRef.current = [];
          setRecordSeconds(0);
          return;
        }
        const audioBlob = new Blob(recordChunksRef.current, { type: mimeType });
        if (audioBlob.size < 400) {
          setRecordSeconds(0);
          return;
        }
        setSending(true);
        try {
          const buf = await audioBlob.arrayBuffer();
          const { encryptedBlob, fileKey, fileIv } = await encryptFileBuffer(buf);
          const { fileId } = await api.uploadEncryptedFile(room.id, encryptedBlob);
          await onSendMessage(
            room.id,
            {
              voice: {
                fileId,
                fileKey,
                fileIv,
                mimeType,
                size: audioBlob.size,
                duration: recordSecondsRef.current
              }
            },
            'voice'
          );
        } finally {
          setSending(false);
          setRecordSeconds(0);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordSeconds(0);
      setRecording(true);
      recordTimerRef.current = setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordSeconds(recordSecondsRef.current);
      }, 1000);
    } catch {
      alert('يرجى السماح بالوصول إلى الميكروفون لتسجيل رسالة صوتية مشفّرة.');
    }
  }

  function sendVoiceRecord() {
    if (!recording) return;
    cancelRecordRef.current = false;
    clearInterval(recordTimerRef.current);
    setRecording(false);
    mediaRecorderRef.current?.stop();
  }

  function cancelVoiceRecord() {
    if (!recording) return;
    cancelRecordRef.current = true;
    clearInterval(recordTimerRef.current);
    setRecording(false);
    mediaRecorderRef.current?.stop();
  }

  return (
    <section className="chat-stage" aria-label="منطقة المحادثة">
      <header className="chat-header">
        <div className="chat-header-info">
          <button type="button" className="icon-btn mobile-back-btn" onClick={onBack} aria-label="رجوع">
            <ArrowRight size={20} />
          </button>

          <div className="avatar" style={{ background: disp.avatarColor }}>
            {room.type === 'group' ? <Users size={18} /> : disp.avatarText}
            {disp.online && <span className="online-dot" />}
          </div>

          <div className="chat-header-text">
            <h2 className="chat-title">
              <span className={`status-name-pill ${disp.online ? 'online' : 'offline'}`}>{disp.title}</span>
              <Lock size={14} color="var(--accent)" title="تشفير كامل من طرف لطرف" />
            </h2>
            <div className="chat-subtitle">
              {room.type === 'group'
                ? `${room.members.length} أعضاء • مشفّرة بالكامل`
                : disp.online
                  ? 'متصل الآن • تشفير E2EE نشط'
                  : 'غير متصل • تشفير E2EE نشط'}
            </div>
          </div>
        </div>

        <div className="chat-header-actions">
          <button
            id="btn-call-audio"
            type="button"
            className="icon-btn accent"
            onClick={() => onStartCall(room, 'audio')}
            disabled={!hasRoomKey}
            title="مكالمة صوتية مشفّرة"
          >
            <Phone size={18} />
          </button>
          <button
            id="btn-call-video"
            type="button"
            className="icon-btn accent"
            onClick={() => onStartCall(room, 'video')}
            disabled={!hasRoomKey}
            title="مكالمة فيديو مشفّرة"
          >
            <Video size={18} />
          </button>
          <button
            id="btn-verify-room"
            type="button"
            className="icon-btn"
            onClick={() => onOpenVerify(room, disp.otherUser || null)}
            title="التحقق من رقم الأمان (E2EE)"
          >
            <ShieldCheck size={19} />
          </button>
        </div>
      </header>

      {room.activeCall && (
        <div className="active-call-banner">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PhoneCall size={17} />
            مكالمة {room.activeCall.type === 'video' ? 'فيديو' : 'صوتية'} مشفّرة جارية الآن ({room.activeCall.participants.length} مشاركين)
          </span>
          <button type="button" onClick={() => onJoinCall(room, room.activeCall.type)}>
            انضم للمكالمة
          </button>
        </div>
      )}

      <div className="messages-scroll" ref={scrollRef}>
        <div className="e2ee-notice">
          <Lock size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
          <span>
            الرسائل والمكالمات في هذه المحادثة محمية بتشفير كامل من طرف إلى طرف (AES-256-GCM). لا يمكن لأحد خارج هذه المحادثة — ولا حتى السيرفر — قراءتها أو سماعها.
          </span>
        </div>

        {!hasRoomKey && (
          <div className="alert info" style={{ alignSelf: 'center', maxWidth: 440 }}>
            بانتظار مشاركة مفتاح التشفير المشترك للمجموعة من أحد الأعضاء المتصلين...
          </div>
        )}

        {messages.map((m) => {
          const isMe = m.senderId === user.id;
          return (
            <div key={m.id} className={`msg-row ${isMe ? 'out' : 'in'}`}>
              {room.type === 'group' && !isMe && <span className="msg-sender">{m.senderName}</span>}
              <div className="msg-bubble">
                {m.decryptError ? (
                  <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    تعذر فك تشفير هذه الرسالة (مفتاح مختلف)
                  </span>
                ) : m.msgType === 'voice' ? (
                  <EncryptedAttachment msg={m} isVoice />
                ) : m.msgType === 'file' ? (
                  <EncryptedAttachment msg={m} isVoice={false} />
                ) : (
                  <div style={{ whiteSpace: 'pre-wrap' }}>{m.payload?.text}</div>
                )}

                <div className="msg-time">
                  <Lock size={10} />
                  <span>{new Date(m.createdAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="typing-bar">
        {typingNames.length > 0 && `${typingNames.join('، ')} يكتب الآن...`}
      </div>

      <form className="composer" onSubmit={handleSendText}>
        <input ref={fileInputRef} type="file" hidden onChange={handleFileSelect} />

        {recording ? (
          <>
            <button
              id="btn-cancel-voice"
              type="button"
              className="icon-btn voice-cancel-btn"
              onClick={cancelVoiceRecord}
              title="حذف وإلغاء التسجيل"
              aria-label="إلغاء التسجيل الصوتي"
            >
              <Trash2 size={20} />
            </button>

            <div className="voice-rec-bar" role="status" aria-live="polite">
              <span className="voice-rec-dot" />
              <span className="voice-rec-timer">
                {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')}
              </span>
              <div className="voice-wave" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <span className="voice-rec-label">تسجيل صوتي مشفّر...</span>
            </div>

            <button
              id="btn-send-voice"
              type="button"
              className="composer-send"
              onClick={sendVoiceRecord}
              title="إرسال الرسالة الصوتية"
              aria-label="إرسال الرسالة الصوتية"
            >
              <Send size={18} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="icon-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={!hasRoomKey || sending}
              title="إرسال ملف أو صورة مشفّرة"
            >
              <Paperclip size={19} />
            </button>

            <textarea
              id="composer-input"
              className="composer-input"
              rows={1}
              placeholder={hasRoomKey ? 'اكتب رسالة مشفّرة...' : 'بانتظار مفتاح التشفير...'}
              value={text}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              disabled={!hasRoomKey}
            />

            {text.trim() ? (
              <button id="btn-send-msg" type="submit" className="composer-send" disabled={!hasRoomKey || sending} title="إرسال">
                <Send size={18} />
              </button>
            ) : (
              <button
                id="btn-record-voice"
                type="button"
                className="composer-send"
                onClick={startVoiceRecord}
                disabled={!hasRoomKey || sending}
                title="تسجيل رسالة صوتية مشفّرة"
              >
                <Mic size={19} />
              </button>
            )}
          </>
        )}
      </form>
    </section>
  );
}
