import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Image, ActivityIndicator, RefreshControl, TextInput, Alert, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';
import { Background } from '../../components/boards/BoardItems';
import Sheet, { Btn } from '../../components/boards/Sheet';
import { TEMPLATES, BACKGROUNDS } from '../../components/boards/templates';
import { boardList, boardSave } from '../../api/boards.api';
import { logError } from '../../utils/logger';

const Tile = ({ path, style }) => { const uri = useSignedUrl(path); return <View style={[style, { backgroundColor: '#2a2f3a', overflow: 'hidden' }]}>{uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}</View>; };

// a small collage of the board's pictures over its background
export function Collage({ board, height, radius = 18 }) {
  const photos = board.photos || [];
  return (
    <View style={{ height, borderRadius: radius, overflow: 'hidden' }}>
      <Background bg={board.background} />
      {photos.length === 1 && <Tile path={photos[0]} style={StyleSheet.absoluteFill} />}
      {photos.length === 2 && <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', gap: 2 }]}>{photos.map((p, i) => <Tile key={i} path={p} style={{ flex: 1 }} />)}</View>}
      {photos.length >= 3 && (
        <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', gap: 2 }]}>
          <Tile path={photos[0]} style={{ flex: 1.2 }} />
          <View style={{ flex: 1, gap: 2 }}>{photos.slice(1, 4).map((p, i) => <Tile key={i} path={p} style={{ flex: 1 }} />)}</View>
        </View>
      )}
      {!photos.length && <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}><Text style={{ fontSize: 40, opacity: 0.5 }}>{board.template === 'family' ? '🏡' : '✨'}</Text></View>}
    </View>
  );
}

export default function BoardsScreen({ navigation }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [kind, setKind] = useState('vision');       // vision | whiteboard
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const cols = width >= 700 ? 3 : 2, cell = (Math.min(width, 1000) - 16 * 2 - 12 * (cols - 1)) / cols;

  const load = useCallback(async () => {
    try { setData(await boardList(kind)); setErr(''); } catch (e) { logError('boards', e); setErr('Could not load your boards.'); }
  }, [kind]);
  useFocusEffect(useCallback(() => { setData(null); load(); }, [load]));

  const create = async (t) => {
    setBusy(true);
    try {
      const b = await boardSave(null, { kind: 'vision', title: name.trim() || t.name, template: t.key, background: { type: t.background.type, value: t.background.value }, items: t.make() });
      setNewOpen(false); setName(''); navigation.navigate('Board', { id: b.id });
    } catch (e) { Alert.alert('Could not make the board', e.message || 'Try again'); }
    setBusy(false);
  };
  const createWhite = async (bg) => {
    setBusy(true);
    try {
      const b = await boardSave(null, { kind: 'whiteboard', title: name.trim() || 'Whiteboard', template: 'white', background: { type: bg.type, value: bg.value } });
      setNewOpen(false); setName(''); navigation.navigate('Board', { id: b.id });
    } catch (e) { Alert.alert('Could not make the whiteboard', e.message || 'Try again'); }
    setBusy(false);
  };
  const WB_BGS = [BACKGROUNDS[1], BACKGROUNDS[13], BACKGROUNDS[0], BACKGROUNDS[12]];
  const wb = kind === 'whiteboard';
  const boards = data?.boards || [], fam = boards.find((b) => b.familyBoard), mine = boards.filter((b) => b.mine && !b.familyBoard), shared = boards.filter((b) => !b.mine && !b.familyBoard);
  const sub = (b) => [b.goals ? `${b.goals} goal${b.goals === 1 ? '' : 's'}` : null, b.achieved ? `${b.achieved} achieved` : null, !b.goals && b.items ? `${b.items} thing${b.items === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ') || 'Empty';
  const Card = ({ b }) => (
    <TouchableOpacity style={{ width: cell }} onPress={() => navigation.navigate('Board', { id: b.id })} accessibilityRole="button" accessibilityLabel={`${b.title} board`}>
      <Collage board={b} height={cell * 0.78} />
      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15, marginTop: 7 }} numberOfLines={1}>{b.title}</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 12 }} numberOfLines={1}>{sub(b)}{!b.mine ? ` · ${b.owner}` : b.sharedWith ? ` · shared with ${b.sharedWith}` : ''}</Text>
    </TouchableOpacity>
  );
  const head = { color: colors.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.8, marginTop: 22, marginBottom: 10, paddingHorizontal: 16 };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 }}>
        <Text style={{ flex: 1, color: colors.text, fontFamily: 'InstrumentSerif', fontSize: 34 }}>Boards</Text>
        <TouchableOpacity onPress={() => setNewOpen(true)} accessibilityLabel="New board" style={{ backgroundColor: colors.primary, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Ionicons name="add" size={20} color="#fff" /><Text style={{ color: '#fff', fontWeight: '700' }}>New</Text>
        </TouchableOpacity>
      </View>
      <View style={{ flexDirection: 'row', marginHorizontal: 16, marginBottom: 4, backgroundColor: colors.surface, borderRadius: 14, padding: 3 }}>
        {[['vision', 'Dreams'], ['whiteboard', 'Whiteboards']].map(([k, l]) => (
          <TouchableOpacity key={k} onPress={() => { if (k !== kind) { setData(null); setKind(k); } }} accessibilityRole="button" accessibilityLabel={l} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 11, backgroundColor: kind === k ? colors.primary : 'transparent' }}>
            <Text style={{ color: kind === k ? '#fff' : colors.textSecondary, fontWeight: '700' }}>{l}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {!data && !err ? <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} /> : (
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
          {!!err && <Text style={{ color: colors.error, padding: 16 }}>{err}</Text>}
          {fam && (
            <TouchableOpacity style={{ marginHorizontal: 16 }} onPress={() => navigation.navigate('Board', { id: fam.id })} accessibilityLabel="Family dreams board">
              <Collage board={fam} height={170} radius={24} />
              <View style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', padding: 16 }]} pointerEvents="none">
                <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 90, backgroundColor: 'rgba(0,0,0,0.45)', borderBottomLeftRadius: 24, borderBottomRightRadius: 24 }} />
                <Text style={{ color: '#fff', fontFamily: 'InstrumentSerif', fontSize: 28 }}>Family dreams</Text>
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13 }}>{sub(fam)} · everyone adds here</Text>
              </View>
            </TouchableOpacity>
          )}
          {!wb && (data?.achieved || 0) > 0 && (
            <TouchableOpacity onPress={() => navigation.navigate('Achieved')} accessibilityLabel="Achieved wall"
              style={{ marginHorizontal: 16, marginTop: 14, backgroundColor: colors.surface, borderRadius: 18, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text style={{ fontSize: 28 }}>🏆</Text>
              <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Achieved wall</Text><Text style={{ color: colors.textSecondary, fontSize: 13 }}>{data.achieved} goal{data.achieved === 1 ? '' : 's'} done. Look how far you’ve come.</Text></View>
              <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
            </TouchableOpacity>
          )}
          <Text style={head}>{wb ? 'MY WHITEBOARDS' : 'MY BOARDS'}</Text>
          {mine.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16 }}>{mine.map((b) => <Card key={b.id} b={b} />)}</View> : (
            <TouchableOpacity onPress={() => setNewOpen(true)} style={{ marginHorizontal: 16, borderRadius: 20, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.border, padding: 26, alignItems: 'center' }} accessibilityLabel="Start your first board">
              <Text style={{ fontSize: 40 }}>{wb ? '✏️' : '✨'}</Text>
              <Text style={{ color: colors.text, fontSize: 18, fontWeight: '700', marginTop: 8 }}>{wb ? 'Start your first whiteboard' : 'Start your first board'}</Text>
              <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 4 }}>{wb ? 'Draw, sketch plans, add sticky notes and shapes. Share it and draw together.' : 'Pictures, goals and big words for the life you want. Only you see it until you share it.'}</Text>
            </TouchableOpacity>
          )}
          {shared.length > 0 && <><Text style={head}>SHARED WITH ME</Text><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16 }}>{shared.map((b) => <Card key={b.id} b={b} />)}</View></>}
        </ScrollView>
      )}

      <Sheet visible={newOpen} onClose={() => setNewOpen(false)} tall title={wb ? 'New whiteboard' : 'New board'}>
        <TextInput value={name} onChangeText={setName} maxLength={80} placeholder="Name (optional)" placeholderTextColor={colors.textTertiary}
          style={{ backgroundColor: colors.surface, color: colors.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16, marginBottom: 14 }} />
        {wb ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {WB_BGS.map((bg) => (
              <TouchableOpacity key={bg.name} disabled={busy} onPress={() => createWhite(bg)} accessibilityLabel={`${bg.name} whiteboard`} style={{ width: '48%' }}>
                <View style={{ height: 96, borderRadius: 16, overflow: 'hidden' }}><Background bg={bg} /></View>
                <Text style={{ color: colors.text, fontWeight: '700', marginTop: 5 }}>{bg.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {TEMPLATES.map((t) => (
            <TouchableOpacity key={t.key} disabled={busy} onPress={() => create(t)} accessibilityLabel={`${t.name} template`} style={{ width: '48%' }}>
              <View style={{ height: 96, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}><Background bg={t.background} /><Text style={{ fontSize: 34 }}>{t.emoji}</Text></View>
              <Text style={{ color: colors.text, fontWeight: '700', marginTop: 5 }}>{t.name}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{t.blurb}</Text>
            </TouchableOpacity>
          ))}
        </View>
        )}
        {busy && <ActivityIndicator color={colors.primary} style={{ marginTop: 14 }} />}
      </Sheet>
    </SafeAreaView>
  );
}
