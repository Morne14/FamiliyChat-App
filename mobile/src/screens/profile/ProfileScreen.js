import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import Avatar from '../../components/common/Avatar';
import { formatLastSeen } from '../../utils/formatters';

export default function ProfileScreen({ navigation, route }) {
  const { colors } = useTheme();
  const { user: me } = useAuth();
  const { onlineUsers } = useSocket();
  const profileUser = route.params?.user || me;
  const isMe = profileUser.id === me.id;
  const isOnline = onlineUsers.has(profileUser.id);

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        {isMe && (
          <TouchableOpacity onPress={() => navigation.navigate('EditProfile')}>
            <Ionicons name="create-outline" size={22} color={colors.headerText} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView>
        <View style={s.hero}>
          <Avatar uri={profileUser.avatar} name={profileUser.name} size={100} />
          <Text style={s.name}>{profileUser.name}</Text>
          <Text style={s.status}>{isOnline ? 'online' : formatLastSeen(profileUser.lastSeen)}</Text>
        </View>

        <View style={s.card}>
          <View style={s.row}>
            <Ionicons name="information-circle-outline" size={22} color={colors.primary} />
            <View style={s.rowText}>
              <Text style={s.rowValue}>{profileUser.about || 'Hey there!'}</Text>
              <Text style={s.rowLabel}>About</Text>
            </View>
          </View>
          <View style={s.divider} />
          <View style={s.row}>
            <Ionicons name="mail-outline" size={22} color={colors.primary} />
            <View style={s.rowText}>
              <Text style={s.rowValue}>{profileUser.email}</Text>
              <Text style={s.rowLabel}>Email</Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.surfaceAlt },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', padding: 12,
  },
  hero: { backgroundColor: c.background, alignItems: 'center', padding: 32, marginBottom: 8 },
  name: { fontSize: 24, fontWeight: '700', color: c.text, marginTop: 12 },
  status: { fontSize: 14, color: c.textSecondary, marginTop: 4 },
  card: { backgroundColor: c.background, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 16 },
  rowText: { flex: 1 },
  rowValue: { fontSize: 15, color: c.text },
  rowLabel: { fontSize: 12, color: c.textSecondary, marginTop: 2 },
  divider: { height: 1, backgroundColor: c.border, marginLeft: 52 },
});
