import React, { useState, useRef, useCallback } from 'react';
import {
  View, TextInput, TouchableOpacity, StyleSheet, Alert,
  ActivityIndicator, Text, Animated, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { useTheme } from '../../contexts/ThemeContext';
import { sendMessage } from '../../api/chat.api';
import { useChatStore } from '../../store';
import { useAuth } from '../../contexts/AuthContext';

export default function MessageInput({ conversationId, replyTo, onCancelReply, onTyping, onStopTyping }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const { addMessage } = useChatStore();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [showAttach, setShowAttach] = useState(false);
  const typingTimer = useRef(null);

  const handleTextChange = (val) => {
    setText(val);
    onTyping?.();
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => onStopTyping?.(), 2000);
  };

  const send = useCallback(async (payload) => {
    setSending(true);
    try {
      const msg = await sendMessage(conversationId, payload);
      addMessage(conversationId, msg);
      setText('');
      onCancelReply?.();
    } catch (err) {
      Alert.alert('Error', 'Failed to send message');
    } finally {
      setSending(false);
    }
  }, [conversationId]);

  const sendText = () => {
    if (!text.trim()) return;
    send({ type: 'TEXT', content: text.trim(), replyToId: replyTo?.id });
  };

  const pickImage = async () => {
    setShowAttach(false);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      quality: 0.8,
    });
    if (!result.canceled) {
      const asset = result.assets[0];
      const type = asset.type === 'video' ? 'VIDEO' : 'IMAGE';
      send({ type, media: { uri: asset.uri, mimeType: asset.mimeType, name: asset.fileName || 'media' } });
    }
  };

  const pickCamera = async () => {
    setShowAttach(false);
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') return Alert.alert('Permission needed', 'Camera access required');
    const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
    if (!result.canceled) {
      const asset = result.assets[0];
      send({ type: 'IMAGE', media: { uri: asset.uri, mimeType: 'image/jpeg', name: 'photo.jpg' } });
    }
  };

  const pickDocument = async () => {
    setShowAttach(false);
    const result = await DocumentPicker.getDocumentAsync({ type: '*/*' });
    if (result.assets?.length) {
      const doc = result.assets[0];
      send({ type: 'FILE', content: doc.name, media: { uri: doc.uri, mimeType: doc.mimeType, name: doc.name } });
    }
  };

  const startRecording = async () => {
    try {
      const { status } = await Audio.requestPermissionsAsync();
      if (status !== 'granted') return Alert.alert('Permission needed', 'Microphone access required');

      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording: rec } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      setRecording(rec);
      setRecordingDuration(0);
      const timer = setInterval(() => setRecordingDuration((d) => d + 1), 1000);
      rec._timer = timer;
    } catch { Alert.alert('Error', 'Could not start recording'); }
  };

  const stopRecording = async () => {
    if (!recording) return;
    clearInterval(recording._timer);
    try {
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      const status = await recording.getStatusAsync();
      const duration = Math.ceil((status.durationMillis || 0) / 1000);
      setRecording(null);
      setRecordingDuration(0);
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      send({ type: 'VOICE', media: { uri, mimeType: 'audio/m4a', name: 'voice.m4a' }, content: `${duration}` });
    } catch { setRecording(null); }
  };

  const cancelRecording = async () => {
    if (!recording) return;
    clearInterval(recording._timer);
    await recording.stopAndUnloadAsync().catch(() => {});
    setRecording(null);
    setRecordingDuration(0);
  };

  const s = styles(colors);
  return (
    <View style={s.container}>
      {replyTo && (
        <View style={s.replyBar}>
          <View style={s.replyContent}>
            <Text style={s.replyLabel}>Replying to {replyTo.sender?.name}</Text>
            <Text numberOfLines={1} style={s.replyText}>{replyTo.content || `[${replyTo.type}]`}</Text>
          </View>
          <TouchableOpacity onPress={onCancelReply} style={s.replyClose}>
            <Ionicons name="close" size={18} color={colors.icon} />
          </TouchableOpacity>
        </View>
      )}

      {recording ? (
        <View style={s.recordingRow}>
          <TouchableOpacity onPress={cancelRecording} style={s.attachBtn}>
            <Ionicons name="trash-outline" size={22} color={colors.error} />
          </TouchableOpacity>
          <Text style={s.recordingTime}>🔴 {recordingDuration}s</Text>
          <TouchableOpacity onPress={stopRecording} style={[s.sendBtn, { backgroundColor: colors.error }]}>
            <Ionicons name="stop" size={20} color="#fff" />
          </TouchableOpacity>
        </View>
      ) : (
        <View style={s.inputRow}>
          <TouchableOpacity style={s.attachBtn} onPress={() => setShowAttach((v) => !v)}>
            <Ionicons name="attach" size={22} color={colors.icon} />
          </TouchableOpacity>
          <TextInput
            style={s.input}
            value={text}
            onChangeText={handleTextChange}
            placeholder="Message"
            placeholderTextColor={colors.textTertiary}
            color={colors.text}
            multiline
            maxLength={4000}
          />
          {text.trim() ? (
            <TouchableOpacity style={s.sendBtn} onPress={sendText} disabled={sending}>
              {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={18} color="#fff" />}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={[s.sendBtn, { backgroundColor: colors.surfaceAlt }]} onPress={startRecording}>
              <Ionicons name="mic" size={20} color={colors.icon} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {showAttach && (
        <View style={s.attachMenu}>
          {[
            { label: 'Camera', icon: 'camera', color: '#FF6B6B', onPress: pickCamera },
            { label: 'Gallery', icon: 'image', color: '#4ECDC4', onPress: pickImage },
            { label: 'Document', icon: 'document', color: '#45B7D1', onPress: pickDocument },
          ].map(({ label, icon, color, onPress }) => (
            <TouchableOpacity key={label} style={s.attachOption} onPress={onPress}>
              <View style={[s.attachIcon, { backgroundColor: color }]}>
                <Ionicons name={icon} size={20} color="#fff" />
              </View>
              <Text style={s.attachLabel}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = (c) => StyleSheet.create({
  container: { backgroundColor: c.background, borderTopWidth: 1, borderTopColor: c.border },
  replyBar: {
    flexDirection: 'row', alignItems: 'center', padding: 8,
    backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.border,
  },
  replyContent: { flex: 1 },
  replyLabel: { fontSize: 12, fontWeight: '600', color: c.primary },
  replyText: { fontSize: 13, color: c.textSecondary },
  replyClose: { padding: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', padding: 8, gap: 8 },
  attachBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1, maxHeight: 120,
    backgroundColor: c.searchBg, borderRadius: 22,
    paddingHorizontal: 14, paddingVertical: Platform.OS === 'ios' ? 10 : 6,
    fontSize: 15,
  },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center',
  },
  recordingRow: { flexDirection: 'row', alignItems: 'center', padding: 8, gap: 12 },
  recordingTime: { flex: 1, fontSize: 16, color: c.error, fontWeight: '600', textAlign: 'center' },
  attachMenu: {
    flexDirection: 'row', justifyContent: 'space-around',
    padding: 16, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.border,
  },
  attachOption: { alignItems: 'center', gap: 6 },
  attachIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  attachLabel: { fontSize: 12, color: c.textSecondary },
});
