import { logError } from '../../utils/logger';
import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TouchableWithoutFeedback,
  Image, Alert, Modal, TextInput, KeyboardAvoidingView, Platform, Linking, Dimensions, Share } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Video, ResizeMode } from 'expo-av';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system';
import { useTheme } from '../../contexts/ThemeContext';
import { formatMessageTime } from '../../utils/formatters';
import VoiceNote from './VoiceNote';
import MediaViewer from './MediaViewer';
import { getMessagePreview } from '../../utils/formatters';
import { useNavigation } from '@react-navigation/native';
import ForwardSheet from './ForwardSheet';
import LinkPreviewCard from './LinkPreviewCard';
import RichText from './RichText';
import { extractUrl } from '../../utils/linkPreview';
import { deleteMessage, starMessage, editMessage, pinMessage, reactToMessage, jarvisAsk, splitJarvisMarkers, JARVIS_ID } from '../../api/chat.api';
import JarvisApproval from './JarvisApproval';
import JarvisPhoto from './JarvisPhoto';
import BriefCard from './BriefCard';
import MailCard from './MailCard';
import { NoticeCard, SystemLine } from './NoticeCard';
import { parseBrief, parseNotice, parseSystemLine } from '../../utils/brief';
import { useChatStore } from '../../store';
import { useSocket } from '../../contexts/SocketContext';
import { retrySend, discardPending } from '../../utils/outbox';
import { useSignedUrl } from '../../utils/media';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

// Stable colour per sender so each person keeps the same name colour in a group
const SENDER_COLORS = ['#E542A3', '#1F7AEC', '#E8A33D', '#20A779', '#B86BE0', '#D9534F', '#17A2B8', '#6C7AE0'];
const senderColor = (id = '') => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return SENDER_COLORS[h % SENDER_COLORS.length];
};

function AlbumTile({ m, size, extra, onPress, onLongPress }) {
  const uri = useSignedUrl(m.mediaUrl);
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={onPress} onLongPress={onLongPress} style={{ width: size, height: size, margin: 1 }}>
      <Image source={{ uri }} style={{ width: size, height: size, borderRadius: 4, backgroundColor: '#1D212C' }} resizeMode="cover" />
      {extra > 0 && (
        <View style={{ ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 4, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 24, fontWeight: '700' }}>+{extra}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

export default function MessageBubble({ message, isOwn, onReply, currentUserId, showSender, album }) {
  const { colors } = useTheme();
  // Selectors: subscribing to the whole store re-rendered EVERY bubble on any store change
  const { broadcastToConversation } = useSocket();
  const updateMessage = useChatStore((st) => st.updateMessage);
  const removeMessage = useChatStore((st) => st.removeMessage);
  const [menuVisible, setMenuVisible] = useState(false);
  const [editVisible, setEditVisible] = useState(false);
  const [editText, setEditText] = useState('');
  const [viewerVisible, setViewerVisible] = useState(false);
  // All photos/videos in this chat, so the viewer can swipe through them
  const [viewerItems, setViewerItems] = useState(null);
  const [viewerStart, setViewerStart] = useState(0);
  const openViewer = (startId) => {
    const all = (useChatStore.getState().messages[message.conversationId] || [])
      .filter((m) => (m.type === 'IMAGE' || m.type === 'VIDEO') && m.mediaUrl && m.status !== 'failed')
      .map((m) => ({ id: m.id, mediaUrl: m.mediaUrl, type: m.type }));
    const i = all.findIndex((m) => m.id === (startId || message.id));
    setViewerItems(i >= 0 ? all : null);
    setViewerStart(Math.max(i, 0));
    setViewerVisible(true);
  };
  const [forwardVisible, setForwardVisible] = useState(false);
  const nav = useNavigation();
  const planText = () => (message.type === 'TEXT' ? (message.content || '') : (getMessagePreview(message) || '')).trim().slice(0, 200);
  const addToCalendar = () => { setMenuVisible(false); nav.navigate('EventEdit', { prefillTitle: planText() }); };
  const addAsTask = () => { setMenuVisible(false); nav.navigate('TaskAdd', { prefillTitle: planText() || 'Task from chat', messageId: message?.id }); };

  // Media lives in a private bucket — sign once and reuse for bubble, voice note and viewer
  const mediaUri = useSignedUrl(message.mediaUrl);

  const isDeleted = message.deletedForEveryone;
  const canEdit = isOwn && !isDeleted && message.type === 'TEXT';
  const isViewableMedia = message.type === 'IMAGE' || message.type === 'VIDEO';
  const isJarvis = message.senderId === JARVIS_ID;
  const plainText = String(message.content || '').replace(/\[\[jarvis-[a-z]+:[^\]]*\]\]/g, '').trim();
  const jarvisParts = isJarvis && message.type === 'TEXT' ? splitJarvisMarkers(message.content) : null;
  const textContent = jarvisParts ? jarvisParts.clean : message.content;
  const jText = isJarvis && message.type === 'TEXT' && message.format !== 'html' && !(jarvisParts?.segments.length > 0);
  const brief = isJarvis && message.type === 'TEXT' && message.format !== 'html' ? parseBrief(message.content) : null;
  // the daily email check: drawn as the same "Emails that need you" card as the dashboard, not a plain list
  const mailDigest = isJarvis && message.type === 'TEXT' && message.format !== 'html' && /^📧\s/u.test(String(message.content || '')) && jarvisParts?.segments.some((x) => x.action)
    ? jarvisParts.segments.filter((x) => x.action).map((x) => x.action) : null;
  // one message, one button (+ maybe the result written under it afterwards): still drawn as a card
  const segs = jarvisParts?.segments || [];
  const oneAction = segs.length > 0 && jarvisParts.actions.length === 1 && segs[0]?.text && segs[1]?.action;
  const noticeTail = oneAction ? segs.slice(2).map((x) => x.text).filter(Boolean) : [];
  const noticeSrc = oneAction ? segs[0].text : (segs.length > 0 ? null : textContent);
  const notice = isJarvis && message.type === 'TEXT' && message.format !== 'html' && !brief && !mailDigest && noticeSrc ? parseNotice(noticeSrc) : null;
  const sysLine = jText && !brief && !notice ? parseSystemLine(message.content) : null;
  const linkUrl = message.type === 'TEXT' && !isDeleted ? extractUrl(textContent) : null;
  const askJarvis = async () => {
    setMenuVisible(false);
    try { await jarvisAsk(message.id); Alert.alert('Asked Jarvis', 'The answer will appear in this chat in a moment.'); }
    catch (e) { Alert.alert('Jarvis', e.message || 'Could not ask Jarvis'); }
  };

  const handleDelete = (forEveryone) => {
    Alert.alert('Delete message', forEveryone ? 'Delete for everyone?' : 'Delete for me?', [
      { text: 'Cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await deleteMessage(message.id, forEveryone);
            if (forEveryone) {
              updateMessage(message.conversationId, message.id, { deletedForEveryone: true, content: null });
            } else {
              removeMessage(message.conversationId, message.id);
            }
          } catch (e) { logError('components/chat/MessageBubble.js', e); }
        },
      },
    ]);
  };

  const handleStar = async () => {
    try {
      await starMessage(message.id);
      Alert.alert('Starred', 'Find it under Settings → Starred Messages.');
    } catch (e) {
      logError('components/chat/MessageBubble.js', e);
      Alert.alert('Couldn’t star message', e.message || 'Please try again.');
    }
  };

  // Optimistic toggle: same emoji removes mine, a different one replaces it
  const handleReact = async (emoji) => {
    setMenuVisible(false);
    const current = message.reactions || [];
    const mine = current.find((r) => r.userId === currentUserId);
    const others = current.filter((r) => r.userId !== currentUserId);
    const next = mine?.emoji === emoji ? others : [...others, { emoji, userId: currentUserId }];
    updateMessage(message.conversationId, message.id, { reactions: next });
    try {
      await reactToMessage(message.id, emoji);
    } catch (err) {
      updateMessage(message.conversationId, message.id, { reactions: current }); // roll back
      Alert.alert('Error', err.message || 'Could not react');
    }
  };

  // Group reactions by emoji for display: [{ emoji, count, mine }]
  const grouped = Object.values(
    (message.reactions || []).reduce((acc, r) => {
      acc[r.emoji] = acc[r.emoji] || { emoji: r.emoji, count: 0, mine: false };
      acc[r.emoji].count += 1;
      if (r.userId === currentUserId) acc[r.emoji].mine = true;
      return acc;
    }, {})
  );

  const handlePin = async () => {
    try {
      await pinMessage(message.conversationId, message.id);
      useChatStore.getState().bumpPins();
      Alert.alert('Pinned', 'Message pinned to this chat');
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not pin message');
    }
  };

  // There was previously no way at all to keep a received photo or video —
  // it only lived inside the chat. Downloads the signed URL to a temp file,
  // then hands it to the device's own gallery via expo-media-library.
  const handleSaveMedia = async () => {
    if (!mediaUri) return Alert.alert('Error', 'Media is still loading — try again in a moment');
    try {
      const { status, canAskAgain } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        return Alert.alert(
          'Permission needed',
          canAskAgain
            ? 'Allow FamilyChat to save photos and videos to your gallery.'
            : 'Photo access was denied. Enable it in Settings → Apps → FamilyChat → Permissions.'
        );
      }

      const ext = message.type === 'VIDEO' ? 'mp4' : 'jpg';
      const localPath = `${FileSystem.cacheDirectory}fc-save-${Date.now()}.${ext}`;
      const { uri: downloadedUri } = await FileSystem.downloadAsync(mediaUri, localPath);

      await MediaLibrary.saveToLibraryAsync(downloadedUri);
      Alert.alert('Saved', message.type === 'VIDEO' ? 'Video saved to your gallery' : 'Photo saved to your gallery');

      // Don't let temp cache files pile up
      FileSystem.deleteAsync(downloadedUri, { idempotent: true }).catch(() => {});
    } catch (err) {
      logError('components/chat/MessageBubble.js:handleSaveMedia', err);
      Alert.alert('Error', err.message || 'Could not save to gallery');
    }
  };

  // FILE messages (PDFs, docs, GIFs that weren't recognised as images) previously
  // rendered as a plain non-interactive row — tapping did nothing at all, which is
  // exactly "uploads but cannot open it". Opens the signed URL externally so the
  // OS hands it to whatever app (PDF viewer, browser, etc.) can handle it.
  const handleOpenFile = async () => {
    if (!mediaUri) return Alert.alert('Error', 'File is still loading — try again in a moment');
    try {
      const canOpen = await Linking.canOpenURL(mediaUri);
      if (!canOpen) {
        return Alert.alert('Cannot open file', 'No app on this device can open this file type.');
      }
      await Linking.openURL(mediaUri);
    } catch (err) {
      logError('components/chat/MessageBubble.js:handleOpenFile', err);
      Alert.alert('Error', err.message || 'Could not open this file');
    }
  };

  const openEdit = () => {
    setEditText(message.content || '');
    setMenuVisible(false);
    setEditVisible(true);
  };

  const handleEdit = async () => {
    const trimmed = editText.trim();
    if (!trimmed || trimmed === message.content) {
      setEditVisible(false);
      return;
    }
    try {
      await editMessage(message.id, trimmed);
      updateMessage(message.conversationId, message.id, { content: trimmed });
      setEditVisible(false);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not edit message');
    }
  };

  const s = styles(colors, isOwn);
  return (
    <>
      <TouchableWithoutFeedback onLongPress={() => { if (!message.status) setMenuVisible(true); }}>
        <View style={s.wrapper}>
          {showSender && !isDeleted && (
            <Text style={[s.senderName, { color: senderColor(message.senderId) }]}>
              {message.sender?.name || 'Unknown'}
              {message.sender?.isBot ? <Text style={s.botTag}>  BOT</Text> : null}
            </Text>
          )}
          {message.replyTo && !isDeleted && (
            <View style={s.replyPreview}>
              <View style={s.replyBar} />
              <View>
                <Text style={s.replyName}>{message.replyTo.sender?.name}</Text>
                <Text style={s.replyContent} numberOfLines={1}>
                  {getMessagePreview(message.replyTo) || `[${message.replyTo.type?.toLowerCase()}]`}
                </Text>
              </View>
            </View>
          )}

          {isDeleted ? (
            <Text style={s.deletedText}>🚫 This message was deleted</Text>
          ) : (
            <>
              {message.type === 'TEXT' && message.format === 'html' && (
                <RichText html={message.content} style={s.text} linkColor={colors.primary} codeBg={`${colors.border}`} />
              )}
              {notice && (
                <NoticeCard n={notice} width={Math.min(Dimensions.get('window').width * 0.78, 420) - 24}>
                  {jarvisParts?.actions.map((id) => <JarvisApproval key={id} actionId={id} canNote />)}
                  {noticeTail.map((t, i) => <Text key={i} style={[s.text, { marginTop: 10 }]}>{t}</Text>)}
                </NoticeCard>
              )}
              {sysLine && <SystemLine text={sysLine} />}
              {brief && <BriefCard brief={brief} createdAt={message.createdAt} width={Math.min(Dimensions.get('window').width * 0.78, 420)} />}
              {mailDigest && <MailCard only={mailDigest} width={Math.min(Dimensions.get('window').width * 0.78, 420) - 31} />}
              {!brief && !mailDigest && !notice && message.type === 'TEXT' && message.format !== 'html' && jarvisParts?.segments.length > 0 && (
                // the email digest: each item with its own Approve / ✏️ right under it
                <>
                  {jarvisParts.segments.map((seg, i) => (seg.action
                    ? <JarvisApproval key={seg.action} actionId={seg.action} canNote />
                    : <Text key={'t' + i} style={[s.text, i > 0 && { marginTop: 10 }]}>{seg.text}</Text>))}
                  {jarvisParts.photos.map((id) => <JarvisPhoto key={id} photoId={id} />)}
                </>
              )}
              {!brief && !notice && !sysLine && message.type === 'TEXT' && message.format !== 'html' && !(jarvisParts?.segments.length > 0) && (
                <>
                  <Text style={s.text}>
                    {linkUrl ? (
                      // Split around the first URL so it renders as its own
                      // tappable segment — previously the whole message was
                      // one plain, non-interactive Text, so a shared link's
                      // URL couldn't be tapped at all.
                      (() => {
                        const idx = textContent.indexOf(linkUrl);
                        const before = textContent.slice(0, idx);
                        const after = textContent.slice(idx + linkUrl.length);
                        return (
                          <>
                            {before}
                            <Text style={s.link} onPress={() => Linking.openURL(linkUrl).catch(() => {})}>
                              {linkUrl}
                            </Text>
                            {after}
                          </>
                        );
                      })()
                    ) : textContent}
                  </Text>
                  {linkUrl && <LinkPreviewCard url={linkUrl} />}
                  {jarvisParts?.photos.map((id) => <JarvisPhoto key={id} photoId={id} />)}
                  {jarvisParts?.actions.map((id) => <JarvisApproval key={id} actionId={id} canNote />)}
                </>
              )}
              {message.type === 'IMAGE' && album && album.length > 1 && (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', width: 222 }}>
                    {album.slice(0, 4).map((m, i) => (
                      <AlbumTile
                        key={m.id}
                        m={m}
                        size={album.length === 3 && i === 0 ? 220 : album.length === 3 ? 109 : 109}
                        extra={i === 3 && album.length > 4 ? album.length - 4 : 0}
                        onPress={() => openViewer(m.id)}
                        onLongPress={() => { if (!message.status) setMenuVisible(true); }}
                      />
                    ))}
                  </View>
                  {!!message.content && <Text style={s.caption}>{message.content}</Text>}
                </>
              )}
              {message.type === 'IMAGE' && !(album && album.length > 1) && (
                <>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => openViewer()}
                    onLongPress={() => { if (!message.status) setMenuVisible(true); }}
                  >
                    <Image
                      source={{ uri: mediaUri }}
                      style={s.image}
                      resizeMode="cover"
                    />
                  </TouchableOpacity>
                  {/* Caption typed alongside the photo — was previously sent to the
                      server but never rendered anywhere, so it looked discarded. */}
                  {!!message.content && <Text style={s.caption}>{message.content}</Text>}
                </>
              )}
              {message.type === 'VIDEO' && (
                <>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => openViewer()}
                    onLongPress={() => { if (!message.status) setMenuVisible(true); }}
                  >
                    <Video
                      source={{ uri: mediaUri }}
                      style={s.image}
                      resizeMode={ResizeMode.COVER}
                      shouldPlay={false}
                      isMuted
                    />
                    <View style={s.playOverlay}>
                      <View style={s.playCircle}>
                        <Ionicons name="play" size={26} color="#fff" style={{ marginLeft: 3 }} />
                      </View>
                    </View>
                  </TouchableOpacity>
                  {!!message.content && <Text style={s.caption}>{message.content}</Text>}
                </>
              )}
              {(message.type === 'VOICE' || message.type === 'AUDIO') && (
                <VoiceNote uri={mediaUri} duration={message.mediaDuration || Number(message.content) || 0} isOwn={isOwn} />
              )}
              {message.type === 'FILE' && (
                <TouchableOpacity
                  style={s.fileRow}
                  onPress={handleOpenFile}
                  onLongPress={() => { if (!message.status) setMenuVisible(true); }}
                  activeOpacity={0.7}
                >
                  <Ionicons name="document-outline" size={22} color={isOwn ? colors.primary : colors.icon} />
                  <Text style={s.fileName} numberOfLines={1}>{message.content || 'File'}</Text>
                  <Ionicons name="open-outline" size={18} color={isOwn ? colors.primary : colors.icon} />
                </TouchableOpacity>
              )}
              {message.isForwarded && (
                <Text style={s.forwarded}>↪ Forwarded</Text>
              )}
            </>
          )}

          {grouped.length > 0 && !isDeleted && (
            <View style={s.reactionRow}>
              {grouped.map(({ emoji, count, mine }) => (
                <TouchableOpacity
                  key={emoji}
                  style={[s.reactionChip, mine && s.reactionChipMine]}
                  onPress={() => handleReact(emoji)}
                >
                  <Text style={s.reactionEmoji}>{emoji}</Text>
                  {count > 1 && <Text style={s.reactionCount}>{count}</Text>}
                </TouchableOpacity>
              ))}
            </View>
          )}

          <View style={s.meta}>
            <Text style={s.time}>{formatMessageTime(message.createdAt)}</Text>
            {isOwn && !isDeleted && (
              <Ionicons
                name={message.status === 'failed' ? 'alert-circle' : message.status === 'sending' ? 'time-outline' : 'checkmark-done'}
                size={14}
                color={message.status === 'failed' ? colors.error : message._read ? colors.tickRead : colors.tickSent}
                style={{ marginLeft: 4 }}
              />
            )}
          </View>
          {message.status === 'failed' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 4 }}>
              <Text style={{ color: colors.error, fontSize: 12 }}>Not sent</Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry sending" onPress={() => retrySend(message.id, broadcastToConversation)}>
                <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600' }}>Retry</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Discard message" onPress={() => discardPending(message.conversationId, message.id)}>
                <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>Delete</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </TouchableWithoutFeedback>

      {/* Context menu */}
      <Modal transparent visible={menuVisible} onRequestClose={() => setMenuVisible(false)}>
        <TouchableWithoutFeedback onPress={() => setMenuVisible(false)}>
          <View style={s.menuOverlay}>
            <View style={s.menuWrap}>
              {!isDeleted && (
                <View style={s.emojiBar}>
                  {QUICK_REACTIONS.map((emoji) => {
                    const mine = (message.reactions || []).some(
                      (r) => r.userId === currentUserId && r.emoji === emoji
                    );
                    return (
                      <TouchableOpacity
                        key={emoji}
                        style={[s.emojiBtn, mine && s.emojiBtnActive]}
                        onPress={() => handleReact(emoji)}
                      >
                        <Text style={s.emojiBtnText}>{emoji}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            <View style={s.menu}>
              {[
                { label: 'Reply', icon: 'return-up-back', onPress: () => { onReply?.(); setMenuVisible(false); } },
                // Android's share sheet has Copy and lets you send the words on to any app (no extra native module needed)
                ...(message.type === 'TEXT' && !isDeleted && plainText ? [{ label: 'Copy / share', icon: 'copy-outline', onPress: () => { setMenuVisible(false); Share.share({ message: plainText }).catch(() => {}); } }] : []),
                { label: 'Star', icon: 'star-outline', onPress: () => { handleStar(); setMenuVisible(false); } },
                ...(canEdit ? [{ label: 'Edit', icon: 'create-outline', onPress: openEdit }] : []),
                { label: 'Pin', icon: 'pin-outline', onPress: () => { handlePin(); setMenuVisible(false); } },
                ...(isViewableMedia && !isDeleted
                  ? [{ label: 'Save', icon: 'download-outline', onPress: () => { handleSaveMedia(); setMenuVisible(false); } }]
                  : []),
                ...(!isJarvis && !isDeleted ? [{ label: 'Ask Jarvis', icon: 'sparkles-outline', onPress: askJarvis }] : []),
                { label: 'Add to calendar', icon: 'calendar-outline', onPress: addToCalendar },
                { label: 'Add as task', icon: 'checkbox-outline', onPress: addAsTask },
                { label: 'Forward', icon: 'arrow-redo-outline', onPress: () => { setMenuVisible(false); setForwardVisible(true); } },
                ...(isOwn ? [{ label: 'Delete for everyone', icon: 'trash', onPress: () => { handleDelete(true); setMenuVisible(false); } }] : []),
                { label: 'Delete for me', icon: 'trash-outline', onPress: () => { handleDelete(false); setMenuVisible(false); } },
              ].map(({ label, icon, onPress }) => (
                <TouchableOpacity key={label} style={s.menuItem} onPress={onPress}>
                  <Ionicons name={icon} size={18} color={label.startsWith('Delete') ? colors.error : colors.text} />
                  <Text style={[s.menuLabel, label.startsWith('Delete') && { color: colors.error }]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            </View>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* Edit modal */}
      <Modal transparent visible={editVisible} onRequestClose={() => setEditVisible(false)} animationType="fade">
        <KeyboardAvoidingView style={s.editOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <TouchableWithoutFeedback onPress={() => setEditVisible(false)}>
            <View style={StyleSheet.absoluteFill} />
          </TouchableWithoutFeedback>
          <View style={s.editBox}>
            <Text style={s.editTitle}>Edit message</Text>
            <TextInput
              style={s.editInput}
              value={editText}
              onChangeText={setEditText}
              multiline
              autoFocus
              color={colors.text}
              selectionColor={colors.primary}
            />
            <View style={s.editActions}>
              <TouchableOpacity style={s.editCancel} onPress={() => setEditVisible(false)}>
                <Text style={{ color: colors.textSecondary, fontSize: 15 }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.editSave} onPress={handleEdit}>
                <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Fullscreen image / video viewer */}
      {isViewableMedia && (
        <MediaViewer
          visible={viewerVisible}
          uri={mediaUri}
          type={message.type}
          items={viewerItems}
          startIndex={viewerStart}
          onClose={() => setViewerVisible(false)}
        />
      )}

      {/* Forward picker */}
      <ForwardSheet
        visible={forwardVisible}
        message={message}
        onClose={() => setForwardVisible(false)}
      />
    </>
  );
}

const styles = (c, isOwn) => StyleSheet.create({
  wrapper: {
    maxWidth: '80%',
    // tablets: long lines are hard to read
    ...(Dimensions.get('window').width >= 700 ? { maxWidth: Math.min(560, Dimensions.get('window').width * 0.8) } : {}),
    alignSelf: isOwn ? 'flex-end' : 'flex-start',
    backgroundColor: isOwn ? c.bubbleOwn : c.bubbleOther,
    borderRadius: 20,
    borderBottomRightRadius: isOwn ? 6 : 20,
    borderBottomLeftRadius: isOwn ? 20 : 6,
    paddingVertical: 8, paddingHorizontal: 12,
    marginVertical: 2,
    marginHorizontal: 10,
    borderWidth: isOwn ? 0 : 1, borderColor: c.border,
  },
  replyPreview: {
    flexDirection: 'row', gap: 6,
    backgroundColor: isOwn ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.05)',
    borderRadius: 8, padding: 6, marginBottom: 4,
  },
  replyBar: { width: 3, borderRadius: 2, backgroundColor: c.primary },
  replyName: { fontSize: 12, fontWeight: '600', color: c.primary },
  replyContent: { fontSize: 12, color: c.textSecondary },
  senderName: { fontSize: 13, fontWeight: '700', marginBottom: 2 },
  botTag: { fontSize: 10, fontWeight: '700', color: c.textSecondary },
  text: { fontSize: 16, color: c.text, lineHeight: 22 },
  link: { color: c.primary, textDecorationLine: 'underline' },
  deletedText: { fontSize: 14, color: c.textTertiary, fontStyle: 'italic' },
  image: { width: 220, height: 160, borderRadius: 8, backgroundColor: '#000' },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center',
  },
  playCircle: {
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center',
  },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fileName: { fontSize: 14, color: c.text, flex: 1 },
  caption: { fontSize: 15, color: c.text, lineHeight: 20, marginTop: 6 },
  forwarded: { fontSize: 11, color: c.textTertiary, fontStyle: 'italic', marginTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', marginTop: 3, gap: 2 },
  time: { fontSize: 11, color: isOwn ? c.textSecondary : c.textTertiary },
  // Reactions
  reactionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  reactionChip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: c.surface, borderRadius: 12,
    paddingHorizontal: 7, paddingVertical: 3,
    borderWidth: 1, borderColor: c.border,
  },
  reactionChipMine: { borderColor: c.accent, backgroundColor: c.inputBg },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { fontSize: 11, fontWeight: '600', color: c.textSecondary },
  // Context menu
  menuOverlay: { flex: 1, backgroundColor: c.overlay, justifyContent: 'center', alignItems: 'center' },
  menuWrap: { alignItems: 'center', gap: 10 },
  emojiBar: {
    flexDirection: 'row', backgroundColor: c.surface, borderRadius: 26,
    paddingHorizontal: 8, paddingVertical: 6, gap: 2,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, elevation: 8,
  },
  emojiBtn: { paddingHorizontal: 7, paddingVertical: 5, borderRadius: 18 },
  emojiBtnActive: { backgroundColor: c.inputBg },
  emojiBtnText: { fontSize: 24 },
  menu: {
    backgroundColor: c.surface, borderRadius: 14, width: 220,
    overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, elevation: 8,
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 10 },
  menuLabel: { fontSize: 15, color: c.text },
  // Edit modal
  editOverlay: { flex: 1, backgroundColor: c.overlay, justifyContent: 'flex-end' },
  editBox: {
    backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 20, paddingBottom: 32,
  },
  editTitle: { fontSize: 16, fontWeight: '700', color: c.text, marginBottom: 12 },
  editInput: {
    backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border,
    borderRadius: 12, padding: 12, fontSize: 15, minHeight: 80,
    textAlignVertical: 'top', marginBottom: 16,
  },
  editActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  editCancel: { paddingVertical: 10, paddingHorizontal: 16 },
  editSave: {
    backgroundColor: c.accent, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 20,
  },
});
