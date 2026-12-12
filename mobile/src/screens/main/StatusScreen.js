import { logError } from '../../utils/logger';
import React, { useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  ActivityIndicator, Alert, Modal, TextInput,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { serif } from '../../theme/fonts';
import { useAuth } from '../../contexts/AuthContext';
import { getStatuses, createStatus } from '../../api/status.api';
import * as ImagePicker from 'expo-image-picker';
import Avatar from '../../components/common/Avatar';
import { formatLastSeen } from '../../utils/formatters';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function StatusScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [statusGroups, setStatusGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [composeVisible, setComposeVisible] = useState(false);
  const [composeText, setComposeText] = useState('');
  const [posting, setPosting] = useState(false);

  useFocusEffect(useCallback(() => {
    getStatuses().then(setStatusGroups).catch(() => {}).finally(() => setLoading(false));
  }, []));

  const myStatuses = statusGroups.find((g) => g.user.id === user.id);
  const others = statusGroups.filter((g) => g.user.id !== user.id);

  // Alert.prompt is iOS-only — on Android it does nothing at all, so "tap to add status" was a dead button.
  const addTextStatus = () => {
    setComposeText('');
    setComposeVisible(true);
  };

  const submitTextStatus = async () => {
    const text = composeText.trim();
    if (!text || posting) return;
    setPosting(true);
    try {
      await createStatus({ type: 'TEXT', content: text, bgColor: '#25D366' });
      setComposeVisible(false);
      await getStatuses().then(setStatusGroups).catch(() => {});
    } catch (e) {
      logError('screens/main/StatusScreen.js', e);
      Alert.alert('Couldn’t post status', e.message || 'Please try again.');
    } finally {
      setPosting(false);
    }
  };

  const addPhotoStatus = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8 });
      if (result.canceled) return;
      await createStatus({ type: 'IMAGE', media: result.assets[0] });
      getStatuses().then(setStatusGroups).catch(() => {});
    } catch (e) {
      logError('screens/main/StatusScreen.js', e);
      Alert.alert('Couldn’t post status', e.message || 'Please try again.');
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.headerTitle}>Status</Text>
      </View>

      <FlatList
        data={[]}
        ListHeaderComponent={() => (
          <View>
            {/* My Status */}
            <TouchableOpacity style={s.myStatus} onPress={() => myStatuses ? navigation.navigate('StatusViewer', { statuses: myStatuses.statuses, statusUser: user, userId: user.id }) : addTextStatus()}>
              <View style={s.myAvatarContainer}>
                <Avatar uri={user.avatar} name={user.name} size={52} />
                {/* The "+" always adds a text update; the row itself opens your existing ones */}
                <TouchableOpacity
                  style={[s.addBtn, { backgroundColor: colors.accent }]}
                  onPress={addTextStatus}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons name="add" size={16} color="#fff" />
                </TouchableOpacity>
              </View>
              <View style={s.statusInfo}>
                <Text style={s.myStatusTitle}>My Status</Text>
                <Text style={s.statusSubtitle}>
                  {myStatuses ? `${myStatuses.statuses.length} update${myStatuses.statuses.length > 1 ? 's' : ''}` : 'Tap to add status update'}
                </Text>
              </View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Post a photo status" style={s.cameraBtn} onPress={addPhotoStatus}>
                <Ionicons name="camera-outline" size={20} color={colors.icon} />
              </TouchableOpacity>
            </TouchableOpacity>

            {others.length > 0 && (
              <Text style={s.sectionTitle}>Recent updates</Text>
            )}

            {others.map((group) => (
              <TouchableOpacity
                key={group.user.id}
                style={s.statusItem}
                onPress={() => navigation.navigate('StatusViewer', { statuses: group.statuses, statusUser: group.user, userId: group.user.id })}
              >
                <View style={[s.statusRing, { borderColor: group.hasUnviewed ? colors.accent : colors.textTertiary }]}>
                  <Avatar uri={group.user.avatar} name={group.user.name} size={48} />
                </View>
                <View style={s.statusInfo}>
                  <Text style={s.statusName}>{group.user.name}</Text>
                  <Text style={s.statusSubtitle}>
                    {formatLastSeen(group.statuses[group.statuses.length - 1]?.createdAt)}
                  </Text>
                </View>
              </TouchableOpacity>
            ))}

            {!loading && others.length === 0 && (
              <View style={s.empty}>
                <Text style={s.emptyIcon}>👁</Text>
                <Text style={s.emptyText}>Status updates from your family will appear here</Text>
              </View>
            )}
          </View>
        )}
        renderItem={null}
      />
      {loading && <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />}

      <Modal visible={composeVisible} transparent animationType="fade" onRequestClose={() => setComposeVisible(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>New Status</Text>
            <TextInput
              style={s.modalInput}
              value={composeText}
              onChangeText={setComposeText}
              placeholder="What's on your mind?"
              placeholderTextColor={colors.textTertiary}
              color={colors.text}
              multiline
              maxLength={300}
              autoFocus
            />
            <View style={s.modalButtons}>
              <TouchableOpacity onPress={() => setComposeVisible(false)} style={s.modalBtn} disabled={posting}>
                <Text style={s.modalCancel}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={submitTextStatus} style={s.modalBtn} disabled={!composeText.trim() || posting}>
                {posting
                  ? <ActivityIndicator color={colors.accent} />
                  : <Text style={[s.modalPost, !composeText.trim() && { opacity: 0.4 }]}>Post</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, padding: 16 },
  headerTitle: { fontSize: 34, fontFamily: serif, letterSpacing: -0.5, color: c.headerText },
  myStatus: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: c.border },
  myAvatarContainer: { position: 'relative' },
  addBtn: { position: 'absolute', bottom: 0, right: 0, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  statusInfo: { flex: 1, marginLeft: 12 },
  myStatusTitle: { fontSize: 16, fontWeight: '600', color: c.text },
  cameraBtn: { padding: 8 },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: c.textTertiary, padding: 16, paddingBottom: 8 },
  statusItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  statusRing: { width: 58, height: 58, borderRadius: 29, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center' },
  statusName: { fontSize: 15, fontWeight: '600', color: c.text },
  statusSubtitle: { fontSize: 13, color: c.textSecondary, marginTop: 2 },
  empty: { alignItems: 'center', padding: 40 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyText: { fontSize: 14, color: c.textSecondary, textAlign: 'center', lineHeight: 20 },
  modalOverlay: { flex: 1, backgroundColor: c.overlay, justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: c.surface, borderRadius: 16, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: c.text, marginBottom: 12 },
  modalInput: {
    backgroundColor: c.inputBg, borderRadius: 10, borderWidth: 1, borderColor: c.border,
    padding: 12, fontSize: 15, minHeight: 90, textAlignVertical: 'top',
  },
  modalButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 14 },
  modalBtn: { paddingHorizontal: 16, paddingVertical: 8, minWidth: 64, alignItems: 'center' },
  modalCancel: { fontSize: 15, color: c.textSecondary, fontWeight: '600' },
  modalPost: { fontSize: 15, color: c.accent, fontWeight: '700' },
});
