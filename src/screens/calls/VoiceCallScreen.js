import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Vibration,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSocket } from '../../contexts/SocketContext';
import { useAuth } from '../../contexts/AuthContext';
import Avatar from '../../components/common/Avatar';
const uuidv4 = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); });

export default function VoiceCallScreen({ navigation, route }) {
  const { conversationId, title, avatar, incomingCallId, callerId, calleeId } = route.params || {};
  const { emit, on, off } = useSocket();
  const { user } = useAuth();
  const [status, setStatus] = useState(incomingCallId ? 'ringing' : 'calling');
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [duration, setDuration] = useState(0);
  const callId = useRef(incomingCallId || uuidv4()).current;
  const timer = useRef(null);

  useEffect(() => {
    if (!incomingCallId) {
      emit('call_initiate', { calleeId: conversationId, callType: 'voice', callId });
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

    Vibration.vibrate([500, 500, 500], true);

    return () => {
      off('call_answered', onAnswered);
      off('call_rejected', onRejected);
      off('call_ended', onEnded);
      clearInterval(timer.current);
      Vibration.cancel();
    };
  }, []);

  const hangUp = () => {
    emit('call_end', { callId, callerId, calleeId: conversationId });
    clearInterval(timer.current);
    navigation.goBack();
  };

  const accept = () => {
    emit('call_answer', { callId, callerId });
    setStatus('connected');
    Vibration.cancel();
    timer.current = setInterval(() => setDuration((d) => d + 1), 1000);
  };

  const reject = () => {
    emit('call_reject', { callId, callerId });
    navigation.goBack();
  };

  const formatDur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Avatar name={title} size={100} style={{ marginBottom: 20 }} />
        <Text style={styles.name}>{title}</Text>
        <Text style={styles.status}>
          {status === 'calling' ? 'Calling...'
            : status === 'ringing' ? 'Incoming voice call'
            : status === 'connected' ? formatDur(duration)
            : status === 'rejected' ? 'Call declined'
            : 'Call ended'}
        </Text>
      </View>

      {status === 'connected' && (
        <View style={styles.controls}>
          <TouchableOpacity style={[styles.ctrlBtn, muted && styles.ctrlActive]} onPress={() => setMuted((m) => !m)}>
            <Ionicons name={muted ? 'mic-off' : 'mic'} size={24} color={muted ? '#fff' : '#111'} />
            <Text style={[styles.ctrlLabel, muted && { color: '#fff' }]}>Mute</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.hangupBtn]} onPress={hangUp}>
            <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
          </TouchableOpacity>
          <TouchableOpacity style={[styles.ctrlBtn, speaker && styles.ctrlActive]} onPress={() => setSpeaker((s) => !s)}>
            <Ionicons name="volume-high" size={24} color={speaker ? '#fff' : '#111'} />
            <Text style={[styles.ctrlLabel, speaker && { color: '#fff' }]}>Speaker</Text>
          </TouchableOpacity>
        </View>
      )}

      {status === 'ringing' && (
        <View style={styles.incomingControls}>
          <TouchableOpacity style={[styles.hangupBtn, { backgroundColor: '#EA0038' }]} onPress={reject}>
            <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
          </TouchableOpacity>
          <TouchableOpacity style={[styles.hangupBtn, { backgroundColor: '#25D366' }]} onPress={accept}>
            <Ionicons name="call" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
      )}

      {status === 'calling' && (
        <View style={styles.controls}>
          <TouchableOpacity style={styles.hangupBtn} onPress={hangUp}>
            <Ionicons name="call" size={28} color="#fff" style={{ transform: [{ rotate: '135deg' }] }} />
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1A1A2E' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 28, fontWeight: '700', color: '#fff', marginBottom: 8 },
  status: { fontSize: 16, color: 'rgba(255,255,255,0.7)' },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 40, padding: 40 },
  incomingControls: { flexDirection: 'row', justifyContent: 'space-evenly', padding: 40 },
  ctrlBtn: { width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  ctrlActive: { backgroundColor: '#075E54' },
  ctrlLabel: { fontSize: 11, color: '#ccc', marginTop: 4 },
  hangupBtn: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#EA0038', alignItems: 'center', justifyContent: 'center' },
});
