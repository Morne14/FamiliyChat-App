import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  FlatList, ActivityIndicator, Alert, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../../contexts/ThemeContext';
import { searchUsers } from '../../api/user.api';
import { createGroup } from '../../api/chat.api';
import { SafeAreaView } from 'react-native-safe-area-context';
import Avatar from '../../components/common/Avatar';
import { useDebounce } from '../../hooks/useDebounce';

export default function NewGroupScreen({ navigation }) {
  const { colors } = useTheme();
  const [step, setStep] = useState('participants'); // 'participants' | 'details'
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState([]);
  const [searching, setSearching] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [icon, setIcon] = useState(null);
  const [creating, setCreating] = useState(false);
  const debouncedQuery = useDebounce(query, 400);

  React.useEffect(() => {
    if (debouncedQuery.length < 2) { setResults([]); return; }
    setSearching(true);
    searchUsers(debouncedQuery).then(setResults).catch(() => {}).finally(() => setSearching(false));
  }, [debouncedQuery]);

  const toggleSelect = (user) => {
    setSelected((prev) =>
      prev.some((u) => u.id === user.id)
        ? prev.filter((u) => u.id !== user.id)
        : [...prev, user]
    );
  };

  const pickIcon = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1] });
    if (!result.canceled) setIcon(result.assets[0]);
  };

  const create = async () => {
    if (!groupName.trim()) return Alert.alert('Error', 'Group name required');
    setCreating(true);
    try {
      const conv = await createGroup({ name: groupName.trim(), participantIds: selected.map((u) => u.id), icon });
      navigation.replace('Chat', { conversationId: conv.id, title: conv.name });
    } catch { Alert.alert('Error', 'Failed to create group'); }
    setCreating(false);
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => step === 'details' ? setStep('participants') : navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>{step === 'participants' ? 'Add Participants' : 'New Group'}</Text>
        {step === 'participants' && selected.length > 0 && (
          <TouchableOpacity onPress={() => setStep('details')} style={s.nextBtn}>
            <Text style={s.nextText}>Next</Text>
            <Ionicons name="arrow-forward" size={18} color="#fff" />
          </TouchableOpacity>
        )}
      </View>

      {step === 'participants' ? (
        <>
          {selected.length > 0 && (
            <View style={s.chips}>
              {selected.map((u) => (
                <TouchableOpacity key={u.id} style={s.chip} onPress={() => toggleSelect(u)}>
                  <Avatar uri={u.avatar} name={u.name} size={32} />
                  <Text style={s.chipName}>{u.name.split(' ')[0]}</Text>
                  <Ionicons name="close-circle" size={14} color={colors.textTertiary} />
                </TouchableOpacity>
              ))}
            </View>
          )}
          <View style={s.searchContainer}>
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput style={s.searchInput} value={query} onChangeText={setQuery}
              placeholder="Search family members" placeholderTextColor={colors.textTertiary} color={colors.text} autoFocus />
          </View>
          {searching && <ActivityIndicator color={colors.primary} style={{ marginTop: 12 }} />}
          <FlatList
            data={results}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => {
              const isSelected = selected.some((u) => u.id === item.id);
              return (
                <TouchableOpacity style={s.item} onPress={() => toggleSelect(item)}>
                  <Avatar uri={item.avatar} name={item.name} size={46} />
                  <Text style={s.itemName}>{item.name}</Text>
                  {isSelected && <Ionicons name="checkmark-circle" size={22} color={colors.accent} />}
                </TouchableOpacity>
              );
            }}
          />
        </>
      ) : (
        <View style={s.details}>
          <TouchableOpacity style={s.iconPicker} onPress={pickIcon}>
            {icon ? (
              <Image source={{ uri: icon.uri }} style={s.iconImg} />
            ) : (
              <View style={[s.iconPlaceholder, { backgroundColor: colors.primary }]}>
                <Ionicons name="camera" size={28} color="#fff" />
              </View>
            )}
          </TouchableOpacity>
          <TextInput
            style={s.nameInput}
            value={groupName}
            onChangeText={setGroupName}
            placeholder="Group name"
            placeholderTextColor={colors.textTertiary}
            color={colors.text}
            maxLength={100}
            autoFocus
          />
          <Text style={s.participantCount}>{selected.length} participants</Text>
          <TouchableOpacity style={s.createBtn} onPress={create} disabled={creating}>
            {creating ? <ActivityIndicator color="#fff" /> : <Text style={s.createBtnText}>Create Group</Text>}
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: { backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10, gap: 8 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '600', color: c.headerText, marginLeft: 8 },
  nextBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.accent, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, gap: 4 },
  nextText: { color: '#fff', fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', padding: 8, gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 4, gap: 4 },
  chipName: { fontSize: 13, color: c.text },
  searchContainer: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.searchBg, borderRadius: 12 },
  searchInput: { flex: 1, fontSize: 15 },
  item: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: c.border },
  itemName: { flex: 1, fontSize: 15, fontWeight: '500', color: c.text },
  details: { padding: 24, alignItems: 'center' },
  iconPicker: { marginBottom: 24 },
  iconImg: { width: 90, height: 90, borderRadius: 45 },
  iconPlaceholder: { width: 90, height: 90, borderRadius: 45, alignItems: 'center', justifyContent: 'center' },
  nameInput: { width: '100%', borderBottomWidth: 2, borderBottomColor: c.accent, paddingVertical: 12, fontSize: 18, textAlign: 'center', marginBottom: 12 },
  participantCount: { fontSize: 13, color: c.textSecondary, marginBottom: 32 },
  createBtn: { backgroundColor: c.accent, borderRadius: 30, paddingHorizontal: 48, paddingVertical: 14 },
  createBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
