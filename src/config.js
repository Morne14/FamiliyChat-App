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
