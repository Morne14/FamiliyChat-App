import { formatDistanceToNow, format, isToday, isYesterday, isThisWeek } from 'date-fns';

// Supabase RPC functions return timestamps without a timezone suffix (e.g. "2026-05-17T02:36:42.683")
// which JavaScript parses as LOCAL time — but the value is actually UTC.
// Appending 'Z' forces correct UTC→local conversion so times display in the device's timezone.
export const toDate = (date) => {
  if (!date) return new Date();
  if (date instanceof Date) return date;
  const s = String(date);
  // Already has timezone info — parse as-is
  if (s.endsWith('Z') || s.includes('+') || s.includes('-', 10)) return new Date(s);
  // No timezone marker → treat as UTC
  return new Date(s + 'Z');
};

export const formatMessageTime = (date) => {
  if (!date) return '';
  return format(toDate(date), 'HH:mm');
};

export const formatConversationTime = (date) => {
  if (!date) return '';
  const d = toDate(date);
  if (isToday(d)) return format(d, 'HH:mm');
  if (isYesterday(d)) return 'Yesterday';
  if (isThisWeek(d)) return format(d, 'EEEE');
  return format(d, 'dd/MM/yyyy');
};

export const formatLastSeen = (date) => {
  if (!date) return 'online';
  return `last seen ${formatDistanceToNow(toDate(date), { addSuffix: true })}`;
};

// Day divider shown between messages sent on different days ("Today", "Yesterday", "Monday", "15 May 2026")
export const formatDateSeparator = (date) => {
  if (!date) return '';
  const d = toDate(date);
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  if (isThisWeek(d)) return format(d, 'EEEE');
  return format(d, 'd MMMM yyyy');
};

// True when both timestamps fall on the same calendar day (local time)
export const isSameDay = (a, b) => {
  if (!a || !b) return false;
  const da = toDate(a);
  const db = toDate(b);
  return da.getFullYear() === db.getFullYear()
    && da.getMonth() === db.getMonth()
    && da.getDate() === db.getDate();
};

export const formatDuration = (seconds) => {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

export const formatFileSize = (bytes) => {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const getMessagePreview = (message) => {
  if (!message) return '';
  if (message.deletedForEveryone) return 'This message was deleted';
  switch (message.type) {
    case 'IMAGE': return '📷 Photo';
    case 'VIDEO': return '🎥 Video';
    // Voice notes are stored as type AUDIO (the app used to only handle VOICE, so the chat list showed the raw
    // length in seconds, e.g. "14", as if someone had texted that number).
    case 'VOICE':
    case 'AUDIO': {
      const secs = Number(message.content);
      return Number.isFinite(secs) && secs > 0 ? `🎤 Voice message (${formatDuration(secs)})` : '🎤 Voice message';
    }
    case 'FILE': return '📎 File';
    default: return String(message.content || '').replace(/\[\[jarvis-[a-z]+:[^\]]*\]\]/g, '').trim();
  }
};

export const getInitials = (name = '') => {
  return name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
};
