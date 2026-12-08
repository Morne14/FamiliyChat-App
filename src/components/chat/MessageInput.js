import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  View, TextInput, TouchableOpacity, StyleSheet, Alert,
  ActivityIndicator, Text, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { useTheme } from '../../contexts/ThemeContext';
import { sendOptimistic } from '../../utils/outbox';
import { scheduleMessage } from '../../api/chat.api';
import { ScheduleSheet, formatWhen } from './ScheduledMessages';
import { getMessagePreview } from '../../utils/formatters';
import { useChatStore } from '../../store';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import { logError } from '../../utils/logger';

// Some Android content providers don't report a mimeType for gallery picks (a
// known expo-image-picker gap). Falling back to a hardcoded 'image/jpeg' in that
// case mislabels GIFs/PNGs/WEBPs — the file's real bytes are a GIF but the server
// is told it's a JPEG, which can stop it from animating. Derive the mimeType from
// the file extension instead, so only a genuinely unknown extension falls back.
const EXT_MIME_MAP = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', bmp: 'image/bmp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
};
const mimeFromName = (name, fallback) => {
  const ext = name?.includes('.') ? name.split('.').pop().toLowerCase() : null;
  return (ext && EXT_MIME_MAP[ext]) || fallback;
};

export default function MessageInput({ conversationId, replyTo, onCancelReply, onTyping, onStopTyping, onScheduled }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const { broadcastToConversation } = useSocket();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [showAttach, setShowAttach] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const typingTimer = useRef(null);
  const recordingRef = useRef(null);

  // Leaving the chat mid-recording used to leave the recorder (and its 1s interval) running in the background.
  useEffect(() => () => {
    const r = recordingRef.current;
    if (r) { clearInterval(r._timer); r.stopAndUnloadAsync().catch(() => {}); }
    clearTimeout(typingTimer.current);
  }, []);

  const handleTextChange = (val) => {
    setText(val);
    onTyping?.();
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => onStopTyping?.(), 2000);
  };

  // Typing "@" or the start of "@jarvis" offers a chip that completes it
  const atWord = /(^|\s)@([a-z]*)$/i.exec(text);
  const suggestJarvis = !!atWord && 'jarvis'.startsWith(atWord[2].toLowerCase()) && atWord[2].length < 6;
  const pickJarvis = () => setText(text.replace(/@[a-z]*$/i, '@jarvis '));

  // The message shows in the chat straight away and the input clears; the upload + server call happen behind it
  // (see utils/outbox.js). A failure leaves a "Not sent — Retry / Delete" bubble instead of a popup.
  const send = useCallback((payload) => {
    setText('');
    onCancelReply?.();
    sendOptimistic(conversationId, payload, { user, broadcast: broadcastToConversation });
  }, [conversationId, user, broadcastToConversation]);

  // Pick a date/time, the server sends it then (even if the app is closed)
  const confirmSchedule = async (when) => {
    const body = text.trim();
    await scheduleMessage(conversationId, body, when, replyTo?.id);
    setShowSchedule(false);
    setText('');
    onCancelReply?.();
    onScheduled?.();
    Alert.alert('Scheduled', `Your message will be sent ${formatWhen(when)}.`);
  };

  const sendText = () => {
    if (!text.trim()) return;
    send({ type: 'TEXT', content: text.trim(), replyToId: replyTo?.id, replyPreview: replyTo });
  };

  const pickImage = async () => {
    setShowAttach(false);
    try {
      // No requestMediaLibraryPermissionsAsync gate: the system photo picker needs no permission, and the
      // gate meant one "Don't allow" blocked photo sending for good (the Alert it showed offered no way out).
      // quality MUST stay 1 (the default 0.2 and anything lower re-encode, which flattens animated GIFs). compressImage()
      // shrinks normal photos at upload time and leaves GIFs alone.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.All,
        allowsMultipleSelection: true,
        selectionLimit: 10,
        quality: 1, // 1 = copy the original bytes (anything lower re-encodes and flattens GIFs; uploads are shrunk by compressImage)
      });
      if (!result.canceled) {
        const caption = text.trim();
        result.assets.forEach((asset, i) => {
          const isVideo = asset.type === 'video';
          const type = isVideo ? 'VIDEO' : 'IMAGE';
          const uriParts = asset.uri.split('/');
          const fallbackName = uriParts[uriParts.length - 1] || (isVideo ? 'video.mp4' : 'photo.jpg');
          const resolvedName = asset.fileName || fallbackName;
          const mimeType = asset.mimeType || mimeFromName(resolvedName, isVideo ? 'video/mp4' : 'image/jpeg');
          send({
            type,
            content: i === 0 ? (caption || null) : null,
            media: { uri: asset.uri, mimeType, name: resolvedName },
          });
        });
      }
    } catch (e) {
      // launchImageLibraryAsync can throw (OEM picker crash, no picker app, etc.) —
      // previously this was unhandled, so the whole attempt failed with zero feedback.
      logError('components/chat/MessageInput.js:pickImage', e);
      Alert.alert('Error', e?.message || 'Could not open the photo library');
    }
  };

  const pickCamera = async () => {
    setShowAttach(false);
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') return Alert.alert('Permission needed', 'Camera access required');
      const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
      if (!result.canceled) {
        const asset = result.assets[0];
        const caption = text.trim();
        send({
          type: 'IMAGE',
          content: caption || null,
          media: { uri: asset.uri, mimeType: 'image/jpeg', name: 'photo.jpg' },
        });
      }
    } catch (e) {
      // Same unhandled-rejection gap as pickImage — this is the most likely cause
      // of "I take a photo and nothing happens": the camera activity threw and the
      // failure vanished instead of reaching the user.
      logError('components/chat/MessageInput.js:pickCamera', e);
      Alert.alert('Error', e?.message || 'Could not take the photo. Please try again.');
    }
  };

  const pickDocument = async () => {
    setShowAttach(false);
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*' });
      if (result.assets?.length) {
        const doc = result.assets[0];
        const mimeType = doc.mimeType || mimeFromName(doc.name, 'application/octet-stream');
        // A GIF (or any image/video) picked via the Files app used to always become
        // a type:'FILE' message — an inert row with no preview and no animation,
        // indistinguishable from a PDF. Route it the same way the gallery picker does.
        const isImage = mimeType.startsWith('image/');
        const isVideo = mimeType.startsWith('video/');
        const type = isImage ? 'IMAGE' : isVideo ? 'VIDEO' : 'FILE';
        send({
          type,
          content: type === 'FILE' ? doc.name : null,
          media: { uri: doc.uri, mimeType, name: doc.name },
        });
      }
    } catch (e) {
      logError('components/chat/MessageInput.js:pickDocument', e);
      Alert.alert('Error', e?.message || 'Could not attach that file');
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
      recordingRef.current = rec;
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
      recordingRef.current = null;
      setRecordingDuration(0);
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      send({ type: 'VOICE', media: { uri, mimeType: 'audio/m4a', name: 'voice.m4a' }, content: `${duration}` });
    } catch { setRecording(null); recordingRef.current = null; }
  };

  const cancelRecording = async () => {
    if (!recording) return;
    clearInterval(recording._timer);
    await recording.stopAndUnloadAsync().catch(() => {});
    setRecording(null);
    recordingRef.current = null;
    setRecordingDuration(0);
  };

  const s = styles(colors);
  return (
    <View style={s.container}>
      {replyTo && (
        <View style={s.replyBar}>
          <View style={s.replyContent}>
            <Text style={s.replyLabel}>Replying to {replyTo.sender?.name}</Text>
            <Text numberOfLines={1} style={s.replyText}>{getMessagePreview(replyTo) || `[${replyTo.type}]`}</Text>
          </View>
          <TouchableOpacity onPress={onCancelReply} style={s.replyClose}>
            <Ionicons name="close" size={18} color={colors.icon} />
          </TouchableOpacity>
        </View>
      )}

      {suggestJarvis && !recording && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mention Jarvis" onPress={pickJarvis}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginLeft: 52, marginBottom: 6, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
          <Text>✨</Text>
          <Text style={{ color: colors.text, fontWeight: '600' }}>@jarvis</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>ask the family assistant</Text>
        </TouchableOpacity>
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
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Attach a file or photo" style={s.attachBtn} onPress={() => setShowAttach((v) => !v)}>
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
            <>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Schedule message" style={s.scheduleBtn} onPress={() => setShowSchedule(true)}>
                <Ionicons name="time-outline" size={22} color={colors.icon} />
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send message" style={s.sendBtn} onPress={sendText}
                onLongPress={() => setShowSchedule(true)} disabled={sending}>
                {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={18} color={colors.accent === '#FFB86B' ? '#1A1208' : '#fff'} />}
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Record a voice message" style={[s.sendBtn, { backgroundColor: colors.surfaceAlt }]} onPress={startRecording}>
              <Ionicons name="mic" size={20} color={colors.icon} />
            </TouchableOpacity>
          )}
        </View>
      )}

      <ScheduleSheet visible={showSchedule} text={text.trim()} onClose={() => setShowSchedule(false)} onConfirm={confirmSchedule} />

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
    backgroundColor: c.searchBg, borderRadius: 24,
    borderWidth: 1, borderColor: c.border,
    paddingHorizontal: 18, paddingVertical: Platform.OS === 'ios' ? 11 : 8,
    fontSize: 16,
  },
  scheduleBtn: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' },
  sendBtn: {
    width: 42, height: 42, borderRadius: 21,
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
