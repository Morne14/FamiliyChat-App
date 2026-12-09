import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { taskReminderList } from '../api/chat.api';
import { logError } from './logger';

// Task reminders ring on THIS phone as local notifications, so they work with the screen locked and no internet.
// The server says which tasks I should be reminded about (fc_task_reminders: mine, plus ones I gave to someone);
// we cancel our old ones and schedule the next 14 days. Re-run on app open/return and after any task change.
// All-day tasks have no time: their reminders count back from 9am on that day.
const TAG = 'task-reminder';
const ALL_DAY_HOUR = 9;
const MAX = 40;                   // with the Google reminders, stays under Android's limit of pending alarms
let running = null;

const when = (t, min) => {
  const d = new Date(t.dueAt);
  if (t.allDay !== false) d.setHours(ALL_DAY_HOUR, 0, 0, 0);
  return new Date(d.getTime() - min * 60000);
};
const body = (t, min) => {
  const parts = [];
  if (min === 0) parts.push(t.allDay !== false ? 'Due today' : 'Due now');
  else parts.push(`Due ${min >= 1440 ? `in ${Math.round(min / 1440)} day${min >= 2880 ? 's' : ''}` : min >= 60 ? `in ${Math.round(min / 60)} h` : `in ${min} min`}`);
  if (t.assigneeName) parts.push(`for ${t.assigneeName}`);
  if (t.listName) parts.push(t.listName);
  return parts.join(' · ');
};

export const syncTaskReminders = () => {
  if (running) return running;          // several screens may ask at once: one sync at a time
  running = (async () => {
    try {
      const perm = await Notifications.getPermissionsAsync();
      if (!perm.granted) return;
      const tasks = await taskReminderList();
      const pending = await Notifications.getAllScheduledNotificationsAsync();
      for (const p of pending) if (p.content?.data?.type === TAG) await Notifications.cancelScheduledNotificationAsync(p.identifier);
      const now = Date.now();
      const due = tasks.flatMap((t) => (t.remindMin || []).map((m) => ({ t, m, at: when(t, m) })))
        .filter((x) => x.at.getTime() > now + 5000)
        .sort((a, b) => a.at - b.at)
        .slice(0, MAX);
      for (const { t, m, at } of due) {
        await Notifications.scheduleNotificationAsync({
          content: { title: `✅ ${t.title}`, body: body(t, m), sound: 'default', data: { type: TAG, taskId: t.id } },
          trigger: Platform.OS === 'android' ? { date: at, channelId: 'default' } : { date: at },
        });
      }
    } catch (err) { logError('utils/taskReminders.js', err); }
    finally { running = null; }
  })();
  return running;
};
