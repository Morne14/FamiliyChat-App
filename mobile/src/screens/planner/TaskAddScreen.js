import React, { useEffect, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import TaskSheet from '../../components/planner/TaskSheet';
import { taskLists } from '../../api/chat.api';
import { searchUsers } from '../../api/user.api';
import { parseTask } from '../../utils/taskParse';

// Make a task from a chat message: the full task sheet, prefilled. The message text is read with the smart parser,
// so "Can you pick up milk tomorrow at 5?" arrives with tomorrow 5pm already set.
// route.params: { prefillTitle, messageId }
export default function TaskAddScreen({ navigation, route }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [lists, setLists] = useState([]);
  const [people, setPeople] = useState([]);
  const [task] = useState(() => {
    const raw = route.params?.prefillTitle || '';
    const p = parseTask(raw);
    return { ...p, title: (p.title || raw).slice(0, 300), notes: p.title !== raw && raw.length > 0 ? raw.slice(0, 4000) : null,
      assigneeId: null, listId: null, sourceMessageId: route.params?.messageId || undefined };
  });
  useEffect(() => {
    taskLists().then((l) => setLists(Array.isArray(l) ? l : [])).catch(() => {});
    searchUsers('').then((u) => setPeople([{ id: user.id, name: 'Me' }, ...(Array.isArray(u) ? u.filter((x) => x.id !== user.id && !x.isBot).map((x) => ({ id: x.id, name: x.name })) : [])])).catch(() => {});
  }, [user.id]);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <TaskSheet task={task} lists={lists} people={people} onClose={() => navigation.goBack()} onSaved={() => navigation.goBack()} />
    </SafeAreaView>
  );
}
