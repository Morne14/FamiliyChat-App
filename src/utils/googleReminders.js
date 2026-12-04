import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { googleEvents } from './googleFeed';
import { logError } from './logger';

// Google events live only in the person's iCal link, so the server never sees them and cannot push reminders.
// Instead each phone schedules its own local notifications for the next few days. Re-run on open and on return
// to the app, so changes in Google are picked up. Timed events remind 10 min before; all-day events at 8am that day.
const LEAD_MIN = 10;
const ALL_DAY_HOUR = 8;           // all-day events: remind at 8am on the day
const DAYS = 7;
const MAX = 50;                   // stay under the OS limit on pending local notifications
const TAG = 'google-reminder';

export const syncGoogleReminders = async () => {
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    const now = new Date();
    const { events, linked } = await googleEvents(now, new Date(now.getTime() + DAYS * 86400000));
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    for (const p of pending) if (p.content?.data?.type === TAG) await Notifications.cancelScheduledNotificationAsync(p.identifier);
    if (!linked) return;
    const due = events
      .map((e) => {
        const st = new Date(e.startsAt);
        const at = e.allDay ? new Date(st.getFullYear(), st.getMonth(), st.getDate(), ALL_DAY_HOUR, 0) : new Date(st.getTime() - LEAD_MIN * 60000);
        return { e, at };
      })
      .filter((x) => x.at.getTime() > now.getTime() + 5000)
      .sort((a, b) => a.at - b.at)
      .slice(0, MAX);
    for (const { e, at } of due) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: e.title,
          body: e.allDay ? 'Today · Google Calendar' : `Starting in ${LEAD_MIN} minutes · Google Calendar`,
          sound: 'default',
          data: { type: TAG },
        },
        trigger: Platform.OS === 'android' ? { date: at, channelId: 'default' } : { date: at },
      });
    }
  } catch (err) { logError('utils/googleReminders.js', err); }
};
