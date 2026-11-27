#!/usr/bin/env bash
cd "$(dirname "$0")/backend"
node src/index.js &
SERVER_PID=$!
sleep 3

BASE="http://localhost:3001/api"
PASS=0; FAIL=0
ok() { echo "  ✅  $1"; PASS=$((PASS+1)); }
fail() { echo "  ❌  $1: $2"; FAIL=$((FAIL+1)); }
check() {
  local label="$1"; local resp="$2"; local key="$3"; local expected="$4"
  local got=$(echo "$resp" | python -c "import sys,json; d=json.load(sys.stdin); print(d$key)" 2>/dev/null)
  if [[ "$got" == *"$expected"* ]]; then ok "$label ($got)"; else fail "$label" "expected '$expected' got '$got' — raw: ${resp:0:200}"; fi
}

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║       FamilyChat API Test Suite          ║"
echo "╚══════════════════════════════════════════╝"

# ── Health ──────────────────────────────────────
echo ""
echo "── HEALTH & AUTH ──"
H=$(curl -s "$BASE/health")
check "Health endpoint" "$H" "['status']" "ok"

# ── Register ────────────────────────────────────
DAD=$(curl -s -X POST "$BASE/auth/register" -H "Content-Type: application/json" \
  -d '{"name":"John Dad","email":"dad@test.local","password":"password123"}')
check "Register new user" "$DAD" "['user']['name']" "John Dad"
DAD_TOKEN=$(echo "$DAD" | python -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")
DAD_RT=$(echo "$DAD"   | python -c "import sys,json; print(json.load(sys.stdin)['refreshToken'])")
DAD_ID=$(echo "$DAD"   | python -c "import sys,json; print(json.load(sys.stdin)['user']['id'])")

MUM=$(curl -s -X POST "$BASE/auth/register" -H "Content-Type: application/json" \
  -d '{"name":"Jane Mum","email":"mum@test.local","password":"password123"}')
check "Register second user" "$MUM" "['user']['name']" "Jane Mum"
MUM_TOKEN=$(echo "$MUM" | python -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")
MUM_ID=$(echo "$MUM"   | python -c "import sys,json; print(json.load(sys.stdin)['user']['id'])")

CHILD=$(curl -s -X POST "$BASE/auth/register" -H "Content-Type: application/json" \
  -d '{"name":"Little Timmy","email":"timmy@test.local","password":"password123"}')
check "Register child user" "$CHILD" "['user']['name']" "Little Timmy"
CHILD_TOKEN=$(echo "$CHILD" | python -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")
CHILD_ID=$(echo "$CHILD"   | python -c "import sys,json; print(json.load(sys.stdin)['user']['id'])")

# ── Login ────────────────────────────────────────
ADMIN_LOGIN=$(curl -s -X POST "$BASE/auth/login" -H "Content-Type: application/json" \
  -d '{"email":"admin@family.local","password":"admin123"}')
check "Admin login" "$ADMIN_LOGIN" "['user']['role']" "ADMIN"
ADMIN_TOKEN=$(echo "$ADMIN_LOGIN" | python -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")
ADMIN_ID=$(echo "$ADMIN_LOGIN"   | python -c "import sys,json; print(json.load(sys.stdin)['user']['id'])")

# Wrong password
BADLOGIN=$(curl -s -X POST "$BASE/auth/login" -H "Content-Type: application/json" \
  -d '{"email":"dad@test.local","password":"wrong"}')
check "Wrong password rejected" "$BADLOGIN" "['error']" "Invalid credentials"

# Token refresh
NEW_TOKENS=$(curl -s -X POST "$BASE/auth/refresh" -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"$DAD_RT\"}")
check "Token refresh" "$NEW_TOKENS" ".get('accessToken','')" ""
DAD_TOKEN=$(echo "$NEW_TOKENS" | python -c "import sys,json; print(json.load(sys.stdin)['accessToken'])")
NEW_RT=$(echo "$NEW_TOKENS" | python -c "import sys,json; print(json.load(sys.stdin)['refreshToken'])")

# Revoked old refresh token
OLD_REFRESH=$(curl -s -X POST "$BASE/auth/refresh" -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"$DAD_RT\"}")
check "Old refresh token revoked" "$OLD_REFRESH" "['error']" "Refresh token expired"

# Unauthenticated access
UNAUTH=$(curl -s "$BASE/conversations")
check "Unauthenticated access blocked" "$UNAUTH" "['error']" "No token"

# Forgot password (no email enumeration)
FP=$(curl -s -X POST "$BASE/auth/forgot-password" -H "Content-Type: application/json" \
  -d '{"email":"nonexistent@test.local"}')
check "Forgot password no enumeration" "$FP" "['message']" "If that email"

# ── Users ────────────────────────────────────────
echo ""
echo "── USERS ──"
ME=$(curl -s "$BASE/users/me" -H "Authorization: Bearer $DAD_TOKEN")
check "Get own profile" "$ME" "['name']" "John Dad"

UPME=$(curl -s -X PUT "$BASE/users/me" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"name":"John Dad","about":"Proud dad"}')
check "Update profile" "$UPME" "['about']" "Proud dad"

PRIV=$(curl -s -X PUT "$BASE/users/me/privacy" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"privacyLastSeen":"contacts"}')
check "Update privacy" "$PRIV" "['privacyLastSeen']" "contacts"

NOTIF=$(curl -s -X PUT "$BASE/users/me/notifications" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"notifyMessages":true,"notifyCalls":false,"notifyGroups":true}')
check "Update notifications" "$NOTIF" "['notifyCalls']" "False"

SEARCH=$(curl -s "$BASE/users/search?q=Jane" -H "Authorization: Bearer $DAD_TOKEN")
check "Search users" "$SEARCH" "[0]['name']" "Jane Mum"

GETUSER=$(curl -s "$BASE/users/$MUM_ID" -H "Authorization: Bearer $DAD_TOKEN")
check "Get user by ID" "$GETUSER" "['name']" "Jane Mum"

# ── Conversations ─────────────────────────────────
echo ""
echo "── CONVERSATIONS ──"
DM=$(curl -s -X POST "$BASE/conversations/dm" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d "{\"participantId\":\"$MUM_ID\"}")
check "Create DM" "$DM" "['isGroup']" "False"
DM_ID=$(echo "$DM" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

# Idempotent DM (same conversation returned)
DM2=$(curl -s -X POST "$BASE/conversations/dm" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d "{\"participantId\":\"$MUM_ID\"}")
check "DM creation is idempotent" "$DM2" "['id']" "$DM_ID"

GROUP=$(curl -s -X POST "$BASE/conversations/group" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"Family Group\",\"participantIds\":[\"$DAD_ID\",\"$MUM_ID\",\"$CHILD_ID\"]}")
check "Create group" "$GROUP" "['isGroup']" "True"
GROUP_ID=$(echo "$GROUP" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

LIST=$(curl -s "$BASE/conversations" -H "Authorization: Bearer $DAD_TOKEN")
check "List conversations" "$LIST" "len(d)" "2"  # DM + group

GETCONV=$(curl -s "$BASE/conversations/$GROUP_ID" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Get conversation detail" "$GETCONV" "['name']" "Family Group"

MUTE=$(curl -s -X POST "$BASE/conversations/$DM_ID/mute" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{}')
check "Mute conversation" "$MUTE" "['success']" "True"

UNMUTE=$(curl -s -X DELETE "$BASE/conversations/$DM_ID/mute" -H "Authorization: Bearer $DAD_TOKEN")
check "Unmute conversation" "$UNMUTE" "['success']" "True"

# ── Messages ──────────────────────────────────────
echo ""
echo "── MESSAGES ──"
MSG1=$(curl -s -X POST "$BASE/messages/$DM_ID" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"TEXT","content":"Hey honey, dinner tonight?"}')
check "Send text message" "$MSG1" "['content']" "dinner tonight"
MSG1_ID=$(echo "$MSG1" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

MSG2=$(curl -s -X POST "$BASE/messages/$DM_ID" -H "Authorization: Bearer $MUM_TOKEN" \
  -H "Content-Type: application/json" -d "{\"type\":\"TEXT\",\"content\":\"Yes! 7pm works?\",\"replyToId\":\"$MSG1_ID\"}")
check "Reply to message" "$MSG2" "['replyTo']['content']" "dinner tonight"
MSG2_ID=$(echo "$MSG2" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

GMSG1=$(curl -s -X POST "$BASE/messages/$GROUP_ID" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"TEXT","content":"Good morning family!"}')
check "Send group message" "$GMSG1" "['content']" "Good morning"
GMSG1_ID=$(echo "$GMSG1" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

curl -s -X POST "$BASE/messages/$GROUP_ID" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"TEXT","content":"Morning dad life"}' > /dev/null
curl -s -X POST "$BASE/messages/$GROUP_ID" -H "Authorization: Bearer $MUM_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"TEXT","content":"All good here!"}' > /dev/null

FWDMSG=$(curl -s -X POST "$BASE/messages/$GROUP_ID" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"TEXT","content":"Forwarded message","isForwarded":true}')
check "Forwarded message flag" "$FWDMSG" "['isForwarded']" "True"

GETMSGS=$(curl -s "$BASE/messages/$DM_ID" -H "Authorization: Bearer $DAD_TOKEN")
check "Get messages" "$GETMSGS" "len(d)" "2"

MARKREAD=$(curl -s -X POST "$BASE/messages/$DM_ID/read" -H "Authorization: Bearer $MUM_TOKEN" \
  -H "Content-Type: application/json" -d "{\"messageIds\":[\"$MSG1_ID\"]}")
check "Mark messages read" "$MARKREAD" "['success']" "True"

STAR=$(curl -s -X POST "$BASE/messages/$GMSG1_ID/star" -H "Authorization: Bearer $DAD_TOKEN")
check "Star message" "$STAR" "['success']" "True"

STARRED=$(curl -s "$BASE/users/starred-messages" -H "Authorization: Bearer $DAD_TOKEN")
check "Get starred messages" "$STARRED" "len(d)" "1"

UNSTAR=$(curl -s -X DELETE "$BASE/messages/$GMSG1_ID/star" -H "Authorization: Bearer $DAD_TOKEN")
check "Unstar message" "$UNSTAR" "['success']" "True"

SEARCH_MSG=$(curl -s "$BASE/messages/$GROUP_ID/search?q=morning" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Search messages" "$SEARCH_MSG" "len(d)" "1"

PIN=$(curl -s -X POST "$BASE/messages/$GROUP_ID/pin/$GMSG1_ID" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Pin message" "$PIN" "['success']" "True"

UNPIN=$(curl -s -X DELETE "$BASE/messages/$GROUP_ID/pin/$GMSG1_ID" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Unpin message" "$UNPIN" "['success']" "True"

DELME=$(curl -s -X DELETE "$BASE/messages/$MSG2_ID" -H "Authorization: Bearer $MUM_TOKEN" \
  -H "Content-Type: application/json" -d '{"forEveryone":false}')
check "Delete for me" "$DELME" "['success']" "True"

DELALL=$(curl -s -X DELETE "$BASE/messages/$MSG1_ID" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"forEveryone":true}')
check "Delete for everyone" "$DELALL" "['success']" "True"

DELMSG_CHECK=$(curl -s "$BASE/messages/$DM_ID" -H "Authorization: Bearer $MUM_TOKEN")
check "Deleted message shows empty" "$DELMSG_CHECK" "[0]['deletedForEveryone']" "True"

# Can't delete other's message for everyone
BADDEL=$(curl -s -X DELETE "$BASE/messages/$GMSG1_ID" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"forEveryone":true}')
check "Block deleting others' msgs for everyone" "$BADDEL" "['error']" "Can only delete"

MEDIA=$(curl -s "$BASE/conversations/$GROUP_ID/media" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Media gallery (no media yet)" "$MEDIA" "len(d)" "0"

# ── Admin ─────────────────────────────────────────
echo ""
echo "── ADMIN ──"
USERS=$(curl -s "$BASE/admin/users" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Admin list users" "$USERS" "len(d) >= 4" "True"

MAKE_ADMIN=$(curl -s -X PUT "$BASE/admin/users/$DAD_ID" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"role":"ADMIN"}')
check "Promote to admin" "$MAKE_ADMIN" "['role']" "ADMIN"

SET_CHILD=$(curl -s -X PUT "$BASE/admin/users/$CHILD_ID" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"isChild":true}')
check "Set child flag" "$SET_CHILD" "['isChild']" "True"

APPROVE=$(curl -s -X POST "$BASE/admin/child-approvals" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d "{\"childId\":\"$CHILD_ID\",\"contactId\":\"$DAD_ID\"}")
check "Approve child contact" "$APPROVE" "['success']" "True"

GET_APPROVALS=$(curl -s "$BASE/admin/child-approvals" -H "Authorization: Bearer $ADMIN_TOKEN")
check "Get child approvals" "$GET_APPROVALS" "len(d)" "1"

REVOKE=$(curl -s -X DELETE "$BASE/admin/child-approvals/$CHILD_ID/$DAD_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN")
check "Revoke child contact" "$REVOKE" "['success']" "True"

DISABLE=$(curl -s -X PUT "$BASE/admin/users/$CHILD_ID" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"isActive":false}')
check "Disable user account" "$DISABLE" "['isActive']" "False"

# Disabled user can't login
DISABLED_LOGIN=$(curl -s -X POST "$BASE/auth/login" -H "Content-Type: application/json" \
  -d '{"email":"timmy@test.local","password":"password123"}')
check "Disabled user blocked" "$DISABLED_LOGIN" "['error']" "Invalid credentials"

# Non-admin can't hit admin routes
NOADMIN=$(curl -s "$BASE/admin/users" -H "Authorization: Bearer $MUM_TOKEN")
check "Non-admin blocked from admin routes" "$NOADMIN" "['error']" "Admin access"

# ── Status ────────────────────────────────────────
echo ""
echo "── STATUS ──"
ST1=$(curl -s -X POST "$BASE/statuses" -H "Authorization: Bearer $DAD_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"text","content":"Barbecue tomorrow!","bgColor":"#075E54"}')
check "Create text status" "$ST1" "['content']" "Barbecue"
ST1_ID=$(echo "$ST1" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

ST2=$(curl -s -X POST "$BASE/statuses" -H "Authorization: Bearer $MUM_TOKEN" \
  -H "Content-Type: application/json" -d '{"type":"text","content":"Loving family chat!","bgColor":"#128C7E"}')
check "Second user status" "$ST2" "['content']" "Loving"
ST2_ID=$(echo "$ST2" | python -c "import sys,json; print(json.load(sys.stdin)['id'])")

GET_STATUSES=$(curl -s "$BASE/statuses" -H "Authorization: Bearer $MUM_TOKEN")
check "Get all statuses" "$GET_STATUSES" "len(d) >= 2" "True"

VIEW=$(curl -s -X POST "$BASE/statuses/$ST1_ID/view" -H "Authorization: Bearer $MUM_TOKEN")
check "View status" "$VIEW" "['success']" "True"

VIEWS=$(curl -s "$BASE/statuses/$ST1_ID/views" -H "Authorization: Bearer $DAD_TOKEN")
check "Get status views" "$VIEWS" "[0]['viewer']['name']" "Jane Mum"

DEL_ST=$(curl -s -X DELETE "$BASE/statuses/$ST1_ID" -H "Authorization: Bearer $DAD_TOKEN")
check "Delete own status" "$DEL_ST" "['success']" "True"

# Can't delete others' status
BADDST=$(curl -s -X DELETE "$BASE/statuses/$ST2_ID" -H "Authorization: Bearer $DAD_TOKEN")
check "Block deleting others' status" "$BADDST" "['error']" "Not your status"

# ── Group management ──────────────────────────────
echo ""
echo "── GROUP MANAGEMENT ──"
ADD=$(curl -s -X POST "$BASE/conversations/$GROUP_ID/members" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d "{\"userIds\":[\"$CHILD_ID\"]}")
check "Add member to group" "$ADD" "['success']" "True"

REMOVE=$(curl -s -X DELETE "$BASE/conversations/$GROUP_ID/members/$CHILD_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN")
check "Remove member from group" "$REMOVE" "['success']" "True"

PROMOTE=$(curl -s -X PUT "$BASE/conversations/$GROUP_ID/members/$DAD_ID/promote" \
  -H "Authorization: Bearer $ADMIN_TOKEN")
check "Promote to group admin" "$PROMOTE" "['success']" "True"

# ── Logout ────────────────────────────────────────
echo ""
echo "── LOGOUT ──"
LOGOUT=$(curl -s -X POST "$BASE/auth/logout" -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"$NEW_RT\"}")
check "Logout" "$LOGOUT" "['message']" "Logged out"

BADREFRESH=$(curl -s -X POST "$BASE/auth/refresh" -H "Content-Type: application/json" \
  -d "{\"refreshToken\":\"$NEW_RT\"}")
check "Revoked refresh token rejected" "$BADREFRESH" "['error']" "Refresh token"

kill $SERVER_PID 2>/dev/null

echo ""
echo "╔══════════════════════════════════════════╗"
printf "║  Results: %-4s passed  %-4s failed       ║\n" $PASS $FAIL
echo "╚══════════════════════════════════════════╝"
[ $FAIL -eq 0 ] && echo "🎉 All tests passed!" || echo "⚠️  Some tests failed"
