import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Image, Alert, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Sheet, { Chip, Btn } from './Sheet';
import WhenPicker from '../planner/WhenPicker';
import { useTheme } from '../../contexts/ThemeContext';
import { useSignedUrl } from '../../utils/media';
import { goalTasks, goalMoney, moneyGoals, newId } from '../../api/boards.api';
import { Ring, money, dueText } from './BoardItems';

const EMOJIS = ['🎯', '🏡', '✈️', '💪', '💰', '🎓', '❤️', '🚗', '🏖️', '📚', '🐶', '🎸', '🌱', '👶', '💍', '🏃'];
const COLORS = ['#1d2536', '#3b2a4a', '#1f3a34', '#4a2a2a', '#27304a', '#4a3b1f'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cents = (t) => { const n = parseFloat(String(t).replace(/[^0-9.]/g, '')); return isFinite(n) ? Math.round(n * 100) : 0; };

// Edit a goal card: name, picture, date, steps (which can become Planner tasks), money, achieved.
export default function GoalSheet({ visible, item, canEdit, onClose, onSave, onItem, onDelete, onAddPhoto, onAchieved }) {
  const { colors } = useTheme();
  const d = item?.data || {};
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState('🎯');
  const [color, setColor] = useState(COLORS[0]);
  const [due, setDue] = useState(null);
  const [note, setNote] = useState('');
  const [steps, setSteps] = useState([]);
  const [mm, setMm] = useState('none');           // none | own | linked
  const [target, setTarget] = useState('');
  const [saved, setSaved] = useState('');
  const [link, setLink] = useState(null);
  const [links, setLinks] = useState(null);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [add, setAdd] = useState('');
  const photo = useSignedUrl(d.photo);

  useEffect(() => {
    if (!visible || !item) return;
    const x = item.data || {};
    setTitle(x.title || ''); setEmoji(x.emoji || '🎯'); setColor(x.color || COLORS[0]); setDue(x.due || null); setNote(x.note || '');
    setSteps((x.steps || []).map((s) => ({ ...s })));
    const m = x.money;
    setMm(!m ? 'none' : m.finGoalId || m.linked ? 'linked' : 'own');
    setTarget(m && m.targetCents !== undefined && !m.finGoalId ? String(m.targetCents / 100) : ''); setSaved(m && m.savedCents !== undefined && !m.finGoalId ? String(m.savedCents / 100) : '');
    setLink(m?.finGoalId || null); setAdd('');
  }, [visible, item?.id]); // eslint-disable-line

  useEffect(() => { if (visible && mm === 'linked' && !links) moneyGoals().then(setLinks).catch(() => setLinks([])); }, [visible, mm]); // eslint-disable-line

  if (!item) return null;
  const achieved = !!item.achievedAt;
  const money_ = () => (mm === 'own' && cents(target) > 0 ? { targetCents: cents(target), savedCents: cents(saved) } : mm === 'linked' && link ? { finGoalId: link } : null);
  const buildData = () => ({ ...d, title: title.trim() || 'My goal', emoji, color, due: due || undefined, note: note.trim() || undefined,
    steps: steps.filter((s) => s.text.trim()).map((s) => ({ id: s.id, text: s.text.trim(), done: !!s.done })), money: money_() || undefined, photo: d.photo });
  const save = async () => {
    if (!canEdit) return onClose();
    setBusy('save');
    try { await onSave(item.id, buildData()); onClose(); } catch (e) { Alert.alert('Could not save', e.message || 'Try again'); }
    setBusy('');
  };
  const makeTasks = async () => {
    setBusy('tasks');
    try {
      const saved_ = await onSave(item.id, buildData());
      const r = await goalTasks(item.id);
      onItem(r.item);
      setSteps((r.item.data.steps || []).map((s) => ({ ...s })));
      Alert.alert(r.created ? 'Tasks added' : 'Nothing new', r.created ? `${r.created} step${r.created === 1 ? '' : 's'} added to your Planner tasks${due ? ', due ' + dueText(due).split(' · ')[1] : ''}.` : 'Every open step already has a task.');
    } catch (e) { Alert.alert('Could not add tasks', e.message || 'Try again'); }
    setBusy('');
  };
  const addMoney = async (c) => {
    if (!c) return;
    setBusy('money');
    try {
      await onSave(item.id, buildData());
      const r = await goalMoney(item.id, c); onItem(r);
      if (mm === 'own') setSaved(String((r.data.money.savedCents || 0) / 100));
      setAdd('');
    } catch (e) { Alert.alert('Could not update', e.message || 'Try again'); }
    setBusy('');
  };
  const pct = Math.round(d.progress || 0);
  const lbl = { color: colors.textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginTop: 18, marginBottom: 8 };
  const input = { backgroundColor: colors.surface, color: colors.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16 };

  return (
    <Sheet visible={visible} onClose={save} tall title={canEdit ? 'Goal' : title || 'Goal'}
      right={<Ring size={40} pct={achieved ? 100 : pct} color={achieved ? '#ffb300' : colors.primary} track={colors.border} width={4}><Text style={{ color: colors.text, fontSize: 11, fontWeight: '700' }}>{achieved ? '✓' : pct + '%'}</Text></Ring>}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <TouchableOpacity disabled={!canEdit} onPress={onAddPhoto} accessibilityLabel="Goal picture" style={[s.photo, { backgroundColor: color }]}>
          {photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <Text style={{ fontSize: 36 }}>{emoji}</Text>}
          {canEdit && <View style={s.cam}><Ionicons name="camera" size={14} color="#fff" /></View>}
        </TouchableOpacity>
        <TextInput value={title} onChangeText={setTitle} editable={canEdit} placeholder="What’s the goal?" placeholderTextColor={colors.textTertiary} maxLength={120}
          style={[input, { flex: 1, fontSize: 18, fontWeight: '600' }]} />
      </View>
      {canEdit && (
        <>
          <Text style={lbl}>LOOK</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {EMOJIS.map((e) => <TouchableOpacity key={e} onPress={() => setEmoji(e)} accessibilityLabel={`Icon ${e}`} style={[s.emo, { backgroundColor: emoji === e ? colors.primary + '33' : colors.surface, borderColor: emoji === e ? colors.primary : 'transparent' }]}><Text style={{ fontSize: 22 }}>{e}</Text></TouchableOpacity>)}
          </View>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            {COLORS.map((c) => <TouchableOpacity key={c} onPress={() => setColor(c)} accessibilityLabel="Card colour" style={[s.dot, { backgroundColor: c, borderColor: color === c ? '#fff' : 'transparent', outlineColor: colors.border }]} />)}
          </View>
        </>
      )}

      <Text style={lbl}>BY WHEN</Text>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Chip colors={colors} icon="calendar-outline" label={due ? dueText(due).split(' · ').pop() : 'No date'} on={!!due} onPress={() => canEdit && setPicker(true)} />
        {due && canEdit ? <TouchableOpacity onPress={() => setDue(null)}><Text style={{ color: colors.textSecondary }}>Clear</Text></TouchableOpacity> : null}
      </View>

      <Text style={lbl}>STEPS</Text>
      {steps.map((st, i) => (
        <View key={st.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <TouchableOpacity disabled={!canEdit} onPress={() => setSteps(steps.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))} accessibilityLabel={st.done ? 'Mark not done' : 'Mark done'}>
            <Ionicons name={st.done ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={st.done ? colors.primary : colors.icon} />
          </TouchableOpacity>
          <TextInput value={st.text} editable={canEdit} onChangeText={(t) => setSteps(steps.map((x, j) => (j === i ? { ...x, text: t } : x)))} maxLength={200}
            style={[input, { flex: 1, paddingVertical: 9 }, st.done && { textDecorationLine: 'line-through', color: colors.textSecondary }]} />
          {st.taskLinked ? <Ionicons name="checkbox-outline" size={18} color={colors.textTertiary} accessibilityLabel="In your Planner" /> : null}
          {canEdit ? <TouchableOpacity onPress={() => setSteps(steps.filter((_, j) => j !== i))} accessibilityLabel="Remove step"><Ionicons name="close-circle" size={22} color={colors.textTertiary} /></TouchableOpacity> : null}
        </View>
      ))}
      {canEdit && steps.length < 30 && (
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
          <Chip colors={colors} icon="add" label="Add a step" onPress={() => setSteps([...steps, { id: newId(), text: '', done: false }])} />
          {steps.some((x) => x.text.trim() && !x.taskLinked && !x.done) && <Chip colors={colors} icon="checkbox-outline" label={busy === 'tasks' ? 'Adding…' : 'Put open steps in my Planner'} onPress={makeTasks} />}
        </View>
      )}

      <Text style={lbl}>MONEY</Text>
      {canEdit && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
          <Chip colors={colors} label="None" on={mm === 'none'} onPress={() => setMm('none')} />
          <Chip colors={colors} label="A target" on={mm === 'own'} onPress={() => setMm('own')} />
          <Chip colors={colors} label="From Money tab" on={mm === 'linked'} onPress={() => setMm('linked')} />
        </View>
      )}
      {mm === 'own' && (
        <View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 4 }}>Goal ($)</Text><TextInput value={target} onChangeText={setTarget} editable={canEdit} keyboardType="decimal-pad" placeholder="3000" placeholderTextColor={colors.textTertiary} style={input} /></View>
            <View style={{ flex: 1 }}><Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 4 }}>Saved so far ($)</Text><TextInput value={saved} onChangeText={setSaved} editable={canEdit} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.textTertiary} style={input} /></View>
          </View>
        </View>
      )}
      {mm === 'linked' && (links === null ? <ActivityIndicator color={colors.primary} /> : links.length === 0 ? <Text style={{ color: colors.textSecondary }}>No savings goals in your Money tab yet.</Text> : (
        <View style={{ gap: 8 }}>
          {links.map((g) => <TouchableOpacity key={g.id} disabled={!canEdit} onPress={() => setLink(g.id)} style={[s.lk, { backgroundColor: colors.surface, borderColor: link === g.id ? colors.primary : 'transparent' }]}>
            <Text style={{ fontSize: 22 }}>{g.emoji || '🎯'}</Text>
            <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontWeight: '600' }}>{g.name}</Text><Text style={{ color: colors.textSecondary, fontSize: 12 }}>{g.budget} · {money(g.savedCents)} of {money(g.targetCents)}</Text></View>
            {link === g.id && <Ionicons name="checkmark-circle" size={22} color={colors.primary} />}
          </TouchableOpacity>)}
        </View>
      ))}
      {mm !== 'none' && canEdit && item.data?.money && (item.data.money.targetCents !== undefined || item.data.money.finGoalId) && (
        <View style={{ marginTop: 12 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 6 }}>Add to what’s saved</Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {[25, 100, 500].map((v) => <Chip key={v} colors={colors} label={`+$${v}`} onPress={() => addMoney(v * 100)} />)}
            <TextInput value={add} onChangeText={setAdd} keyboardType="decimal-pad" placeholder="Other $" placeholderTextColor={colors.textTertiary} style={[input, { width: 100, paddingVertical: 8 }]} />
            {!!add && <Chip colors={colors} label="Add" on onPress={() => addMoney(cents(add))} />}
          </View>
        </View>
      )}

      <Text style={lbl}>NOTE</Text>
      <TextInput value={note} onChangeText={setNote} editable={canEdit} multiline placeholder="Why this matters, ideas…" placeholderTextColor={colors.textTertiary} maxLength={1000} style={[input, { minHeight: 64, textAlignVertical: 'top' }]} />

      {canEdit && (
        <View style={{ gap: 10, marginTop: 22 }}>
          <Btn colors={colors} icon={achieved ? 'refresh' : 'trophy'} label={achieved ? 'Not done yet' : 'Mark achieved 🎉'} kind={achieved ? 'secondary' : 'primary'}
            onPress={async () => { setBusy('ach'); try { await onSave(item.id, buildData()); await onAchieved(!achieved); onClose(); } catch (e) { Alert.alert('Could not update', e.message); } setBusy(''); }} />
          <Btn colors={colors} label="Done" kind="secondary" onPress={save} disabled={!!busy} />
          <Btn colors={colors} icon="trash-outline" label="Delete this goal" kind="danger" onPress={() => Alert.alert('Delete this goal?', 'Its tasks stay in your Planner.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { onDelete(item.id); onClose(); } }])} />
        </View>
      )}
      <WhenPicker visible={picker} dateOnly title="Goal date" value={due ? new Date(due + 'T09:00:00') : null} onClose={() => setPicker(false)} onConfirm={(dt) => { setDue(iso(dt)); setPicker(false); }} />
    </Sheet>
  );
}
const s = StyleSheet.create({
  photo: { width: 84, height: 84, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  cam: { position: 'absolute', right: 4, bottom: 4, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 10, padding: 4 },
  emo: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  dot: { width: 34, height: 34, borderRadius: 17, borderWidth: 3 },
  lk: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 2 },
});
