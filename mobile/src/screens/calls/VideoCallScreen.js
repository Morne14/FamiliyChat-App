import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSocket } from '../../contexts/SocketContext';
const uuidv4 = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); });
import Avatar from '../../components/common/Avatar';

export default function VideoCallScreen({ navigation, route }) {
  const { conversationId, title, incomingCallId, callerId } = route.params || {};
  const { emit, on, off } = useSocket();
  const [status, setStatus] = useState(incomingCallId ? 'ringing' : 'calling');
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [duration, setDuration] = useState(0);
  const callId = useRef(incomingCallId || uuidv4()).current;
  const timer = useRef(null);

  useEffect(() => {
    if (!incomingCallId) {
      emit('call_initiate', { calleeId: conversationId, callType: 'video', callId });
    }

    const onAnswered = () => {
      setStatus('connected');
      timer.current = setInterval(() => setDuration((d) => d + 1), 1000);
    };
    const onRejected = () => { setStatus('rejected'); setTimeout(() => navigation.goBack(), 2000); };
    const onEnded = () => { clearInterval(timer.current); setStatus('ended'); setTimeout(() => navigation.goBack(), 1500); };

    on('call_answered', onAnswered);
    on('call_rejected', onRejected);
    on('call_ended', onEnded);

    return () => {
      off('call_answered', onAnswered);
      off('call_rejected', onRejected);
      off('call_ended', onEnded);
      clearInterval(timer.current);
    };
  }, []);

  const hangUp = () => { emit('call_end', { callId, callerId, calleeId: conversationId }); navigation.goBack(); };
  const accept = () => { emit('call_answer', { callId, callerId }); setStatus('connected'); timer.current = setInterval(() => setDuration((d) => d + 1), 1000); };
  const reject = () => { emit('call_reject', { callId, callerId }); navigation.goBack(); };
  const formatDur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <SafeAreaView style={styles.container}>
      {/* Remote video placeholder */}
      <View style={styles.remoteVideo}>
        <Avatar name={title} size={120} />
        <Text style={styles.name}>{title}</Text>
        <Text style={styles.statusText}>
          {status === 'connected' ? formatDur(duration) : status === 'calling' ? 'Calling...' : status === 'ringing' ? 'Incoming video call' : 'Call ended'}
        </Text>
      </View>

      {/* Local video pip placeholder */}
      {status === 'connected' && (
        <View style={styles.localVideo}>
          <Ionicons name={cameraOff ? 'videocam-off' : 'videocam'} size={24} color="#fff" />
        </View>
      )}

      {/* Controls */}
      <View style={styles.controls}>
        {status === 'connected' && (
          <>
            <TouchableOpacity style={[styles.ctrlBtn, muted && styles.ctrlActive]} onPress={() => setMuted((m) => !m)}>
              <Ionicons name={muted ? 'mic-off' : 'mic'} size={22} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity style={styles.hangupBtn} onPress={hangUp}>
              <Ionicons name="call" size={26} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.ctrlBtn, cameraOff && styles.ctrlActive]} onPress={() => setCameraOff((v) => !v)}>
              <Ionicons name={cameraOff ? 'videocam-off' : 'videocam'} size={22} color="#fff" />
            </TouchableOpacity>
          </>
        )}
        {status === 'ringing' && (
          <>
            <TouchableOpacity style={[styles.hangupBtn, { backgroundColor: '#EA0038' }]} onPress={reject}>
              <Ionicons name="call" size={26} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.hangupBtn, { backgroundColor: '#25D366' }]} onPress={accept}>
              <Ionicons name="videocam" size={26} color="#fff" />
            </TouchableOpacity>
          </>
        )}
        {status === 'calling' && (
          <TouchableOpacity style={styles.hangupBtn} onPress={hangUp}>
            <Ionicons name="call" size={26} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0D1117' },
  remoteVideo: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  name: { fontSize: 24, fontWeight: '700', color: '#fff' },
  statusText: { fontSize: 15, color: 'rgba(255,255,255,0.6)' },
  localVideo: {
    position: 'absolute', top: 60, right: 16, width: 80, height: 110,
    backgroundColor: '#1F2C34', borderRadius: 12, alignItems: 'center', justifyContent: 'center',
  },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 32, paddingVertical: 32 },
  ctrlBtn: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  ctrlActive: { backgroundColor: 'rgba(255,255,255,0.35)' },
  hangupBtn: { width: 68, height: 68, borderRadius: 34, backgroundColor: '#EA0038', alignItems: 'center', justifyContent: 'center' },
});
