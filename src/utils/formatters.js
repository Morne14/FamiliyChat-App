import { formatDistanceToNow, format, isToday, isYesterday, isThisWeek } from 'date-fns';

export const formatMessageTime = (date) => {
  return format(new Date(date), 'HH:mm');
};

export const formatConversationTime = (date) => {
  if (!date) return '';
  const d = new Date(date);
  if (isToday(d)) return format(d, 'HH:mm');
  if (isYesterday(d)) return 'Yesterday';
  if (isThisWeek(d)) return format(d, 'EEEE');
  return format(d, 'dd/MM/yyyy');
};

export const formatLastSeen = (date) => {
  if (!date) return 'online';
  return `last seen ${formatDistanceToNow(new Date(date), { addSuffix: true })}`;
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
    case 'VOICE': return '🎤 Voice note';
    case 'FILE': return '📎 File';
    default: return message.content || '';
  }
};

export const getInitials = (name = '') => {
  return name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
};
