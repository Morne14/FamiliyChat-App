import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../../contexts/ThemeContext';
import { updateGroup } from '../../api/chat.api';
import { useChatStore } from '../../store';
import Avatar from '../../components/common/Avatar';

/**
 * Edit a group's photo, name and description.
 *
 * Previously the "edit" pencil on Group Info just navigated back to the chat and
 * the group photo was a plain, untappable <Avatar> — so there was no way to change
 * either. fc_update_group already supported all three fields.
 */
export default function GroupEditScreen({ navigation, route }) {
  const { conversationId, group } = route.params;
  const { colors } = useTheme();
  const updateConversation = useChatStore((s) => s.updateConversation);

  const [name, setName] = useState(group?.name || '');
  const [description, setDescription] = useState(group?.description || '');
  const [newIcon, setNewIcon] = useState(null);   // locally picked image, not yet uploaded
  const [saving, setSaving] = useState(false);

  // No requestMediaLibraryPermissionsAsync gate: the system photo picker needs no permission (profile,
  // register and new-group photos already work this way), and the gate made Android 14 show a second
  // "select photos to allow" screen first — and refused outright after a "Don't allow", with no way out.
  const pickIcon = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!result.canceled) setNewIcon(result.assets[0]);
    } catch (err) {
      Alert.alert('Couldn’t open photos', err.message || 'Try again');
    }
  };

  const dirty = name.trim() !== (group?.name || '')
    || description.trim() !== (group?.description || '')
    || !!newIcon;

  const handleSave = async () => {
    if (!name.trim()) return Alert.alert('Error', 'Group name cannot be empty');
    if (!dirty) return navigation.goBack();

    setSaving(true);
    try {
      // fc_update_group COALESCEs nulls, so unchanged fields are left alone
      const updated = await updateGroup(conversationId, {
        name: name.trim(),
        description: description.trim(), // '' clears it on the server
        icon: newIcon ? { uri: newIcon.uri } : undefined,
      });
      // keep the chat list in sync without a refetch
      updateConversation(conversationId, {
        name: updated?.name ?? name.trim(),
        icon: updated?.icon,
        description: updated?.description,
      });
      navigation.goBack();
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not save changes');
    } finally {
      setSaving(false);
    }
  };

  const s = styles(colors);
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={s.iconBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.headerText} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Edit Group</Text>
        <TouchableOpacity onPress={handleSave} disabled={saving || !dirty} style={s.iconBtn}>
          {saving
            ? <ActivityIndicator color={colors.headerText} />
            : <Text style={[s.save, !dirty && { opacity: 0.4 }]}>Save</Text>}
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <TouchableOpacity style={s.photoWrap} onPress={pickIcon} activeOpacity={0.8}>
            {newIcon
              ? <Image source={{ uri: newIcon.uri }} style={s.photo} />
              : <Avatar uri={group?.icon} name={group?.name} size={110} />}
            <View style={s.cameraBadge}>
              <Ionicons name="camera" size={18} color="#fff" />
            </View>
          </TouchableOpacity>
          <Text style={s.photoHint}>Tap to change group photo</Text>

          <Text style={s.label}>Group Name</Text>
          <TextInput
            style={s.input}
            value={name}
            onChangeText={setName}
            placeholder="Group name"
            placeholderTextColor={colors.textTertiary}
            maxLength={60}
            color={colors.text}
          />

          <Text style={s.label}>Description</Text>
          <TextInput
            style={[s.input, s.multiline]}
            value={description}
            onChangeText={setDescription}
            placeholder="What's this group about?"
            placeholderTextColor={colors.textTertiary}
            multiline
            maxLength={300}
            color={colors.text}
          />
          <Text style={s.counter}>{description.length}/300</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  header: {
    backgroundColor: c.headerBg, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 10,
  },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: c.headerText, marginLeft: 6 },
  iconBtn: { padding: 8, minWidth: 44, alignItems: 'center' },
  save: { fontSize: 16, fontWeight: '700', color: c.headerText },
  body: { padding: 24, alignItems: 'stretch' },
  photoWrap: { alignSelf: 'center', marginTop: 8 },
  photo: { width: 110, height: 110, borderRadius: 55 },
  cameraBadge: {
    position: 'absolute', right: -2, bottom: -2,
    backgroundColor: c.accent, width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 3, borderColor: c.background,
  },
  photoHint: { textAlign: 'center', color: c.textSecondary, fontSize: 13, marginTop: 10 },
  label: { fontSize: 13, fontWeight: '600', color: c.textSecondary, marginBottom: 6, marginTop: 24 },
  input: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 14, fontSize: 15,
  },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  counter: { textAlign: 'right', color: c.textTertiary, fontSize: 11, marginTop: 6 },
});
