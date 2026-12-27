import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  SwitchCamera,
  PhoneOff,
  MonitorUp,
  Lock,
  ShieldCheck,
  Volume2
} from 'lucide-react';
import {
  ExternalE2EEKeyProvider,
  Room,
  RoomEvent,
  Track,
  isE2EESupported
} from 'livekit-client';
import E2EEWorker from 'livekit-client/e2ee-worker?worker';
import { api } from '../services/api.js';
import { getSocket } from '../services/socket.js';
import { deriveCallE2eeKey } from '../crypto/e2ee.js';
import { startOutgoingRingback, stopAllTones } from '../services/ringtone.js';
import { getRoomDisplay } from './Sidebar.jsx';

function MediaTile({ participant, isLocal, mirror }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (participant.videoTrack && el) {
      if (typeof participant.videoTrack.attach === 'function') {
        participant.videoTrack.attach(el);
        return () => participant.videoTrack.detach(el);
      } else if (participant.videoTrack instanceof MediaStream) {
        el.srcObject = participant.videoTrack;
      }
    }
  }, [participant.videoTrack]);

  useEffect(() => {
    const el = audioRef.current;
    if (!isLocal && participant.audioTrack && el) {
      if (typeof participant.audioTrack.attach === 'function') {
        participant.audioTrack.attach(el);
        el.play?.().catch(() => {});
        return () => participant.audioTrack.detach(el);
      } else if (participant.audioTrack instanceof MediaStream) {
        el.srcObject = participant.audioTrack;
        el.play?.().catch(() => {});
      }
    }
  }, [participant.audioTrack, isLocal]);

  return (
    <div className="call-tile">
      {participant.hasVideo ? (
        <video
          ref={videoRef}
          className={mirror ? 'mirror' : undefined}
          autoPlay
          playsInline
          muted={isLocal}
        />
      ) : (
        <div className="avatar lg" style={{ background: participant.avatarColor || '#0f5c4d' }}>
          {(participant.name || 'م').slice(0, 2)}
        </div>
      )}
      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}
      <div className="call-tile-label">
        {participant.name} {isLocal ? '(أنت)' : ''}
      </div>
    </div>
  );
}

export default function CallModal({ room, callType, currentUser, roomKey, onClose }) {
  const [status, setStatus] = useState('جارٍ الاتصال المشفّر...');
  const [engineLabel, setEngineLabel] = useState('E2EE');
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(callType === 'video');
  const [facingMode, setFacingMode] = useState('user');
  const [switchingCam, setSwitchingCam] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [tiles, setTiles] = useState([]);
  const [error, setError] = useState('');

  const lkRoomRef = useRef(null);
  const localStreamRef = useRef(null);
  const peersRef = useRef(new Map());

  const disp = getRoomDisplay(room, currentUser.id);

  useEffect(() => {
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let closedOnce = false;
    const socket = getSocket();

    const safeClose = (msg) => {
      if (closedOnce || cancelled) return;
      closedOnce = true;
      stopAllTones();
      if (msg) setStatus(msg);
      lkRoomRef.current?.disconnect();
      setTimeout(() => {
        if (!cancelled) onClose();
      }, 650);
    };

    const onDeclined = ({ roomId: declinedRoomId, displayName }) => {
      if (declinedRoomId !== room.id) return;
      if (room.type === 'dm') {
        safeClose(`رفض ${displayName || 'الطرف الآخر'} المكالمة`);
      }
    };

    const onCallEnded = ({ roomId: endedRoomId, endedBy }) => {
      if (endedRoomId !== room.id) return;
      if (endedBy && endedBy === currentUser.id) return;
      safeClose('أنهى الطرف الآخر المكالمة');
    };

    socket?.on('call:declined', onDeclined);
    socket?.on('call:ended', onCallEnded);

    async function startCall() {
      try {
        await api.ringRoom(room.id, callType);
        const tokenData = await api.getCallToken(room.id);
        if (cancelled) return;

        if (tokenData.mode === 'livekit' && tokenData.token && tokenData.url) {
          await startLiveKitE2EE(tokenData);
        } else {
          await startP2PFallback(tokenData);
        }
      } catch (err) {
        stopAllTones();
        if (!cancelled) {
          setError(err.message || 'تعذر بدء المكالمة. تأكد من السماح للميكروفون والكاميرا.');
        }
      }
    }

    async function startLiveKitE2EE(tokenData) {
      const canE2EE = isE2EESupported();
      let roomOpts = {
        adaptiveStream: true,
        dynacast: true
      };

      if (canE2EE) {
        setEngineLabel('LiveKit E2EE (AES-GCM)');
        const keyProvider = new ExternalE2EEKeyProvider();
        const callKey = await deriveCallE2eeKey(roomKey, room.id);
        await keyProvider.setKey(callKey);
        roomOpts = {
          ...roomOpts,
          e2ee: {
            keyProvider,
            worker: new E2EEWorker()
          }
        };
      } else {
        setEngineLabel('LiveKit DTLS-SRTP');
      }

      const lkRoom = new Room(roomOpts);

      const syncParticipants = () => {
        const list = [];
        const local = lkRoom.localParticipant;
        const localCam = local.getTrackPublication(Track.Source.Camera)?.track;
        const localScreen = local.getTrackPublication(Track.Source.ScreenShare)?.track;
        list.push({
          id: local.identity || currentUser.id,
          name: currentUser.displayName,
          avatarColor: currentUser.avatarColor,
          isLocal: true,
          videoTrack: localScreen || localCam || null,
          hasVideo: Boolean((localScreen && !localScreen.isMuted) || (localCam && !localCam.isMuted))
        });

        for (const p of lkRoom.remoteParticipants.values()) {
          const cam = p.getTrackPublication(Track.Source.Camera)?.track;
          const scr = p.getTrackPublication(Track.Source.ScreenShare)?.track;
          const audPub =
            p.getTrackPublication(Track.Source.Microphone) ||
            Array.from(p.audioTrackPublications.values())[0];
          const aud = audPub?.track || null;
          list.push({
            id: p.identity,
            name: p.name || p.identity,
            isLocal: false,
            videoTrack: scr || cam || null,
            audioTrack: aud,
            hasVideo: Boolean(scr || cam)
          });
        }
        setTiles(list);
        if (lkRoom.remoteParticipants.size > 0) {
          stopAllTones();
          setStatus(`متصل • ${lkRoom.remoteParticipants.size + 1} مشاركين في المكالمة`);
        } else if (!closedOnce) {
          startOutgoingRingback();
          setStatus('يرن الآن • بانتظار الرد...');
        }
      };

      lkRoom
        .on(RoomEvent.ParticipantConnected, syncParticipants)
        .on(RoomEvent.ParticipantDisconnected, () => {
          if (room.type === 'dm') {
            safeClose('أنهى الطرف الآخر المكالمة');
            return;
          }
          syncParticipants();
        })
        .on(RoomEvent.TrackSubscribed, syncParticipants)
        .on(RoomEvent.TrackUnsubscribed, syncParticipants)
        .on(RoomEvent.LocalTrackPublished, syncParticipants)
        .on(RoomEvent.LocalTrackUnpublished, syncParticipants)
        .on(RoomEvent.TrackMuted, syncParticipants)
        .on(RoomEvent.TrackUnmuted, syncParticipants)
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          setAudioBlocked(!lkRoom.canPlaybackAudio);
        })
        .on(RoomEvent.Reconnecting, () => setStatus('جارٍ إعادة الاتصال...'))
        .on(RoomEvent.Reconnected, () => syncParticipants());

      await lkRoom.connect(tokenData.url, tokenData.token);
      if (canE2EE) {
        await lkRoom.setE2EEEnabled(true);
      }

      // Unlock mobile audio playback
      try {
        await lkRoom.startAudio();
      } catch {
        setAudioBlocked(true);
      }
      setAudioBlocked(!lkRoom.canPlaybackAudio);

      try {
        await lkRoom.localParticipant.setMicrophoneEnabled(true);
      } catch {
        setMicOn(false);
        setError('يرجى السماح للمتصفح بالوصول إلى الميكروفون ثم اضغط زر المايك.');
      }

      if (callType === 'video') {
        try {
          await lkRoom.localParticipant.setCameraEnabled(true, { facingMode: 'user' });
        } catch {
          setCamOn(false);
        }
      }

      lkRoomRef.current = lkRoom;
      syncParticipants();
    }

    async function startP2PFallback(tokenData) {
      setEngineLabel('WebRTC DTLS-SRTP (وضع محلي)');
      const socket = getSocket();
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: callType === 'video'
        });
      } catch {
        stream = new MediaStream();
        setMicOn(false);
        setCamOn(false);
      }
      localStreamRef.current = stream;

      const remoteStreams = new Map();
      const refreshTiles = () => {
        const list = [
          {
            id: currentUser.id,
            name: currentUser.displayName,
            avatarColor: currentUser.avatarColor,
            isLocal: true,
            videoTrack: stream,
            hasVideo: stream.getVideoTracks().some((t) => t.enabled)
          }
        ];
        for (const [peerId, info] of remoteStreams.entries()) {
          list.push({
            id: peerId,
            name: info.name,
            isLocal: false,
            videoTrack: info.stream,
            audioTrack: info.stream,
            hasVideo: info.stream.getVideoTracks().length > 0
          });
        }
        setTiles(list);
      };

      const createPeer = (targetUserId, targetName, initiator) => {
        if (peersRef.current.has(targetUserId)) return peersRef.current.get(targetUserId);
        const pc = new RTCPeerConnection({ iceServers: tokenData.iceServers });
        stream.getTracks().forEach((t) => pc.addTrack(t, stream));

        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            socket?.emit('webrtc:signal', { roomId: room.id, targetUserId, data: { candidate: ev.candidate } });
          }
        };

        pc.ontrack = (ev) => {
          const remoteStream = ev.streams[0];
          if (remoteStream) {
            remoteStreams.set(targetUserId, { name: targetName, stream: remoteStream });
            refreshTiles();
          }
        };

        peersRef.current.set(targetUserId, pc);

        if (initiator) {
          pc.createOffer()
            .then((offer) => pc.setLocalDescription(offer).then(() => offer))
            .then((offer) => socket?.emit('webrtc:signal', { roomId: room.id, targetUserId, data: { sdp: offer } }));
        }
        return pc;
      };

      const onPeerJoined = ({ roomId: rId, userId, displayName }) => {
        if (rId !== room.id || userId === currentUser.id) return;
        createPeer(userId, displayName, true);
      };

      const onPeerLeft = ({ roomId: rId, userId }) => {
        if (rId !== room.id) return;
        peersRef.current.get(userId)?.close();
        peersRef.current.delete(userId);
        remoteStreams.delete(userId);
        refreshTiles();
      };

      const onSignal = async ({ roomId: rId, fromUserId, fromDisplayName, data }) => {
        if (rId !== room.id) return;
        const pc = createPeer(fromUserId, fromDisplayName, false);
        if (data.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          if (data.sdp.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket?.emit('webrtc:signal', { roomId: room.id, targetUserId: fromUserId, data: { sdp: answer } });
          }
        } else if (data.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
        }
      };

      socket?.on('webrtc:peer_joined', onPeerJoined);
      socket?.on('webrtc:peer_left', onPeerLeft);
      socket?.on('webrtc:signal', onSignal);
      socket?.emit('webrtc:join', { roomId: room.id });

      setStatus('متصل • بانتظار انضمام الطرف الآخر');
      refreshTiles();

      return () => {
        socket?.emit('webrtc:leave', { roomId: room.id });
        socket?.off('webrtc:peer_joined', onPeerJoined);
        socket?.off('webrtc:peer_left', onPeerLeft);
        socket?.off('webrtc:signal', onSignal);
      };
    }

    startCall();

    return () => {
      cancelled = true;
      stopAllTones();
      socket?.off('call:declined', onDeclined);
      socket?.off('call:ended', onCallEnded);
      lkRoomRef.current?.disconnect();
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
      api.leaveCall(room.id).catch(() => {});
      getSocket()?.emit('webrtc:leave', { roomId: room.id });
    };
  }, [room.id, callType]);

  async function unlockAudio() {
    if (!lkRoomRef.current) return;
    try {
      await lkRoomRef.current.startAudio();
      setAudioBlocked(false);
    } catch {
      // ignore
    }
  }

  async function toggleMic() {
    const next = !micOn;
    setMicOn(next);
    if (lkRoomRef.current) {
      await lkRoomRef.current.localParticipant.setMicrophoneEnabled(next);
    } else if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = next));
    }
  }

  async function toggleCam() {
    const next = !camOn;
    setCamOn(next);
    if (lkRoomRef.current) {
      try {
        await lkRoomRef.current.localParticipant.setCameraEnabled(next, next ? { facingMode } : undefined);
      } catch {
        setCamOn(!next);
      }
    } else if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = next));
    }
  }

  async function switchCamera() {
    if (!camOn || switchingCam) return;
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setSwitchingCam(true);
    try {
      if (lkRoomRef.current) {
        const local = lkRoomRef.current.localParticipant;
        const camPub = local.getTrackPublication(Track.Source.Camera);
        const camTrack = camPub?.track;

        let switched = false;
        if (camTrack && typeof camTrack.restartTrack === 'function') {
          try {
            await camTrack.restartTrack({ facingMode: { exact: nextMode } });
            switched = true;
          } catch {
            try {
              const devices = await Room.getLocalDevices('videoinput');
              const currentId = camTrack.mediaStreamTrack?.getSettings?.()?.deviceId;
              if (devices.length > 1) {
                const wantBack = nextMode === 'environment';
                const preferred =
                  devices.find(
                    (d) =>
                      d.deviceId !== currentId &&
                      (wantBack ? /back|rear|environment/i.test(d.label) : /front|user|face/i.test(d.label))
                  ) || devices.find((d) => d.deviceId !== currentId);
                if (preferred) {
                  await camTrack.restartTrack({ deviceId: { exact: preferred.deviceId } });
                  switched = true;
                }
              }
            } catch {
              // continue to ideal facingMode fallback
            }
          }

          if (!switched) {
            await camTrack.restartTrack({ facingMode: nextMode });
            switched = true;
          }
        } else {
          await local.setCameraEnabled(true, { facingMode: nextMode });
          switched = true;
        }

        if (switched) {
          setFacingMode(nextMode);
        }
      } else if (localStreamRef.current) {
        const newStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: nextMode } }
        });
        const newVideoTrack = newStream.getVideoTracks()[0];
        if (newVideoTrack) {
          const oldTracks = localStreamRef.current.getVideoTracks();
          oldTracks.forEach((t) => {
            localStreamRef.current.removeTrack(t);
            t.stop();
          });
          localStreamRef.current.addTrack(newVideoTrack);
          for (const pc of peersRef.current.values()) {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
            if (sender) {
              await sender.replaceTrack(newVideoTrack);
            }
          }
          setFacingMode(nextMode);
        }
      }
    } catch {
      setError('تعذر تبديل الكاميرا على هذا الجهاز.');
      setTimeout(() => setError(''), 3000);
    } finally {
      setSwitchingCam(false);
    }
  }

  async function toggleScreen() {
    if (!lkRoomRef.current) return;
    const next = !screenOn;
    try {
      await lkRoomRef.current.localParticipant.setScreenShareEnabled(next);
      setScreenOn(next);
    } catch {
      // user cancelled screen share
    }
  }

  const canShareScreen = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  return (
    <div className="call-overlay" role="dialog" aria-label="شاشة المكالمة المشفّرة">
      <div className="call-topbar">
        <div>
          <div style={{ fontWeight: 700, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{disp.title}</span>
            <span style={{ fontFamily: 'monospace', fontSize: '0.88rem', opacity: 0.8 }}>{mm}:{ss}</span>
          </div>
          <div style={{ fontSize: '0.78rem', opacity: 0.78, marginTop: 2 }}>{error || status}</div>
        </div>

        <span className="badge" style={{ background: 'rgba(20, 184, 150, 0.18)', color: '#5eead4' }}>
          <ShieldCheck size={14} />
          {engineLabel}
        </span>
      </div>

      {audioBlocked && (
        <div style={{ padding: '10px 18px', background: 'rgba(15, 118, 110, 0.35)', textAlign: 'center' }}>
          <button type="button" className="btn btn-primary" onClick={unlockAudio}>
            <Volume2 size={18} />
            اضغط هنا لتشغيل الصوت (مطلوب على المتصفح)
          </button>
        </div>
      )}

      <div className="call-grid">
        {tiles.length === 0 ? (
          <div className="call-tile">
            <div className="avatar lg" style={{ background: disp.avatarColor }}>
              {disp.avatarText}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.9rem', opacity: 0.85 }}>
              <Lock size={15} />
              جارٍ تفعيل التشفير الكامل للمكالمة...
            </div>
          </div>
        ) : (
          tiles.map((t) => (
            <MediaTile
              key={t.id}
              participant={t}
              isLocal={t.isLocal}
              mirror={t.isLocal && facingMode === 'user' && !screenOn}
            />
          ))
        )}
      </div>

      <div className="call-controls">
        <button type="button" className={`call-ctrl-btn ${!micOn ? 'off' : ''}`} onClick={toggleMic} title="الميكروفون">
          {micOn ? <Mic size={22} /> : <MicOff size={22} />}
        </button>

        <button type="button" className={`call-ctrl-btn ${!camOn ? 'off' : ''}`} onClick={toggleCam} title="الكاميرا">
          {camOn ? <Video size={22} /> : <VideoOff size={22} />}
        </button>

        {camOn && (
          <button
            id="btn-switch-camera"
            type="button"
            className="call-ctrl-btn"
            onClick={switchCamera}
            disabled={switchingCam}
            title={facingMode === 'user' ? 'التبديل إلى الكاميرا الخلفية' : 'التبديل إلى الكاميرا الأمامية'}
            aria-label={facingMode === 'user' ? 'التبديل إلى الكاميرا الخلفية' : 'التبديل إلى الكاميرا الأمامية'}
          >
            <SwitchCamera size={22} />
          </button>
        )}

        {lkRoomRef.current && canShareScreen && (
          <button
            type="button"
            className={`call-ctrl-btn ${screenOn ? 'off' : ''}`}
            onClick={toggleScreen}
            title="مشاركة الشاشة"
          >
            <MonitorUp size={22} />
          </button>
        )}

        <button id="btn-end-call" type="button" className="call-ctrl-btn end" onClick={onClose} title="إنهاء المكالمة">
          <PhoneOff size={22} />
        </button>
      </div>
    </div>
  );
}
