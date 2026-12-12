/**
 * Feature flags.
 *
 * calls: Voice/video call UI is hidden.
 *   The signalling layer (ringing, accept/reject/hang-up over Supabase broadcast)
 *   is fully implemented, but there is no media transport — no WebRTC, so no audio
 *   or video is ever transmitted. The screens would show "connected" and count
 *   seconds while sending silence, which reads as a broken app rather than an
 *   unfinished feature.
 *
 *   To re-enable once react-native-webrtc + a TURN server are wired up,
 *   set this to true — the screens and navigation routes are still in place.
 */
export const FEATURES = {
  calls: false,
};

// Boards (vision board / whiteboard): while it is being tested only these accounts see the Boards tab.
// Set to null to turn it on for everyone.
export const BOARDS_PREVIEW = null;   // null = Boards for everyone. To trial a change on one account first, list their ids here.
export const boardsOn = (user) => !!user && (BOARDS_PREVIEW === null || BOARDS_PREVIEW.includes(user.id));
