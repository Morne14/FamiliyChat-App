# Boards (vision board + whiteboard) and tablet support — plan

Agreed 12 Dec 2026. Over-the-air updates only: **no new APK** (the installed app already has react-native-svg,
gesture-handler and reanimated, which is all the drawing needs).

## Decisions
- Boards are private by default and can be shared with chosen family members (live editing together).
- Kids (Kaylee) get boards too: she can share with family only. Jarvis's board tools are adults-only (they cost money).
- Vision board = goals with progress + free inspiration collage + a shared "family dreams" board. No Jarvis coaching check-ins.
- Whiteboard = pen drawing + boxes/arrows + Jarvis builds flows + live brainstorming together.
- Devices: phone, Android tablet with stylus, desktop app.
- Tablet: the installed APK is locked to **portrait** (AndroidManifest screenOrientation). Landscape needs a new APK,
  which the user doesn't want now. Tablet work is therefore portrait-first: two-pane layouts at ≥ 600 dp width.
- Desktop: needs a new desktop installer (not over-the-air). Ask before building it (step 4).

## Steps
0. **Tablet (portrait):** two panes on wide screens (chat list + chat, Planner list + task, Settings), sensible max
   widths (bubbles, forms, recipes), screens use useWindowDimensions. Phones unchanged.
1. **Whiteboard on the phone/tablet:** pen (6 colours, 3 sizes, highlighter, eraser, undo/redo, smoothed strokes),
   boxes / sticky notes / text, arrows that stay attached, pinch zoom + two-finger pan + "fit all", autosave,
   sharing, live strokes and name tags.
2. **Vision board:** photos (phone or chat), quotes, big words; move/resize/rotate; goal cards with steps that become
   real tasks and a progress ring; shared family dreams board.
3. **Jarvis:** "map out X" draws boxes and arrows (auto-layout); "turn this board into tasks" (Approve); optional
   "look at my drawing" (picture to the AI, ~1-2¢).
4. **Desktop:** Boards view with mouse/pen, new desktop installer.

## Data (sketch)
- `Board` (id, ownerId, kind vision|whiteboard, title, background, createdAt)
- `BoardMember` (boardId, userId, role edit|view); RLS: only members see a board; kids can only add family members
- `BoardItem` (id, boardId, type stroke|box|note|text|arrow|image|goal, x, y, w, h, rotation, z, data jsonb,
  updatedBy, updatedAt) — one row per item, last write wins per item, strokes stored simplified
- Goals: goal item + tasks linked by goalId; progress = done / total steps
- Live: realtime on BoardItem for saved changes + a broadcast channel for in-progress strokes and cursors
- Photos: private storage bucket, like chat media

## Targets
- An idea is on the board within 3 seconds of opening it
- Drawing keeps up with the finger on a 500-stroke board
- A shared board shows the other person's line within about 1 second
- Nothing lost if the app closes mid-drawing

## Vision board scope (agreed 12 Dec 2026)
Photos: gallery, camera, crop (native editor), frames (none / polaroid / tape / round / shadow), captions,
photo from a web link (page picture), "Jarvis finds pictures" (adults; free Openverse library, no key).
Look: ready templates (My 2027, Dream home, Travel, Health, Money, blank), backgrounds (colours, gradients, paper, photo),
stickers + emoji + fonts for big words, "Play my board" slideshow. (Save-as-image / send-to-chat needs a native module -> next APK.)
Goals: goal cards with steps -> real Planner tasks, progress ring, money goals (own target or linked to a Money goal),
Achieved stamp + Achieved wall. Family dreams board shared by everyone.
Build order: vision board first; whiteboard reuses the same tables / sharing / live sync.
Status: database done (boards.sql, backend/audit-boards.js 62/62).
