import React, { useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  SafeAreaView, ActivityIndicator, Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { getStatuses, createStatus, deleteStatus } from '../../api/status.api';
import * as ImagePicker from 'expo-image-picker';
import Avatar from '../../components/common/Avatar';
import { formatLastSeen } from '../../utils/formatters';
import { Ionicons } from '@expo/vector-icons';

export default function StatusScreen({ navigation }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [statusGroups, setStatusGroups] = useState([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    getStatuses().then(setStatusGroups).catch(() => {}).finally(() => setLoading(false));
  }, []));

  const myStatuses = statusGroups.find((g) => g.user.id === user.id);
  const others = statusGroups.filter((g) => g.user.id !== user.id);

  const addTextStatus = async () => {
    Alert.prompt('New Status', 'What\'s on your mind?', async (text) => {
      if (!text?.trim()) return;
      try {
        await createStatus({ type: 'text', content: text.trim(), bgColor: '#25D366' });
        getStatuses().then(setStatusGroups);
      } catch {}
    });
  };

  const addPhotoStatus = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8 });
    if (!result.canceled) {
      try {
        await createStatus({ type: 'image', media: result.assets[0] });
        getStatuses().then(setStatusGroups);
      } catch {}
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
            <TouchableOpacity style={s.myStatus} onPress={() => myStatuses ? navigation.navigate('StatusViewer', { statuses: myStatuses.statuses, userId: user.id }) : addTextStatus()}>
              <View style={s.myAvatarContainer}>
                <Avatar uri={user.avatar} name={user.name} size={52} />
                <View style={[s.addBtn, { backgroundColor: colors.accent }]}>
                  <Ionicons name="add" size={16} color="#fff" />
                </View>
              </View>
              <View style={s.statusInfo}>
                <Text style={s.myStatusTitle}>My Status</Text>
                <Text style={s.statusSubtitle}>
                  {myStatuses ? `${myStatuses.statuses.length} update${myStatuses.statuses.length > 1 ? 's' : ''}` : 'Tap to add status update'}
                </Text>
              </View>
              <TouchableOpacity style={s.cameraBtn} onPress={addPhotoStatus}>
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
                onPress={() => navigation.navigate('StatusViewer', { statuses: group.statuses, userId: group.user.id })}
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
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, padding: 16 },
  headerTitle: { fontSize: 20, fontWeight: '700', color: c.headerText },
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
});
