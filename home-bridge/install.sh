#!/usr/bin/env bash
# Installs the FamilyChat home bridge as a service on a Raspberry Pi / Debian / Ubuntu computer.
# Run from inside the unpacked home-bridge folder:   sudo bash install.sh
# Safe to run again (updates the code, keeps settings and pairings).
set -euo pipefail

APP_DIR=/opt/familychat-bridge
SVC_USER=familychat
NEED_NODE=20

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run it with sudo:  sudo bash install.sh"
[ -f bridge.js ] && [ -f package.json ] || die "Run this from inside the home-bridge folder."
command -v apt-get >/dev/null || die "This installer is for Raspberry Pi OS / Debian / Ubuntu."

say "1/6  Node.js (needs version ${NEED_NODE} or newer)"
node_major() { node -v 2>/dev/null | sed 's/^v\([0-9]*\).*/\1/' || echo 0; }
if [ "$(node_major)" -lt "$NEED_NODE" ] 2>/dev/null || ! command -v node >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs
fi
echo "Node $(node -v)"

say "2/6  Python tools for Smart Life keys (tinytuya)"
apt-get install -y -qq python3-venv python3-pip >/dev/null
if [ ! -x "$APP_DIR/tinytuya-venv/bin/python" ]; then
  mkdir -p "$APP_DIR"
  python3 -m venv "$APP_DIR/tinytuya-venv"
fi
"$APP_DIR/tinytuya-venv/bin/pip" install -q --upgrade tinytuya

say "3/6  Service user '${SVC_USER}' (no login, no password)"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$SVC_USER"

say "4/6  Copying the bridge to ${APP_DIR}"
mkdir -p "$APP_DIR"
# code only: never overwrite settings, pairings or keys that are already there
for f in bridge.js simulator.js package.json package-lock.json HUB-SETUP.md; do [ -f "$f" ] && cp -f "$f" "$APP_DIR/"; done
for d in drivers tools test; do [ -d "$d" ] && { rm -rf "${APP_DIR:?}/$d"; cp -r "$d" "$APP_DIR/"; }; done
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
touch .env
chown -R "$SVC_USER:$SVC_USER" "$APP_DIR"
chmod 600 .env
for f in homekit-pairings.json tuya-devices.json tuya-snapshot.json; do [ -f "$f" ] && chmod 600 "$f"; done

say "5/6  Start-on-boot service"
cat > /etc/systemd/system/familychat-bridge.service <<UNIT
[Unit]
Description=FamilyChat home bridge (alarm, cameras, thermostat, Smart Life)
Wants=network-online.target
After=network-online.target

[Service]
User=${SVC_USER}
WorkingDirectory=${APP_DIR}
ExecStart=$(command -v node) ${APP_DIR}/bridge.js
Restart=always
RestartSec=5
# exit 2 = hub token rejected, 3 = nothing set up yet: wait for a fix instead of restarting every 5 s
RestartPreventExitStatus=2 3
# lock it down: it only needs its own folder and the network
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${APP_DIR}
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable familychat-bridge >/dev/null

say "6/6  Helper commands"
cat > /usr/local/bin/familychat-bridge <<'CMD'
#!/usr/bin/env bash
# familychat-bridge setup | check | pair-thermostat | smartlife-keys | start | stop | status | log
APP=/opt/familychat-bridge
as() { sudo -u familychat "$@"; }
case "${1:-}" in
  setup)           as node "$APP/tools/setup.js" ;;
  check)           sudo systemctl stop familychat-bridge; as node "$APP/tools/check.js"; echo; echo "(bridge stopped for the check: run  familychat-bridge start)";;
  pair-thermostat) sudo systemctl stop familychat-bridge; as node "$APP/tools/pair-homekit.js" "${@:2}" ;;
  smartlife-keys)  cd "$APP" && sudo -u familychat "$APP/tinytuya-venv/bin/python" -m tinytuya wizard && \
                   sudo -u familychat cp devices.json tuya-devices.json && \
                   { [ -f snapshot.json ] && sudo -u familychat cp snapshot.json tuya-snapshot.json || true; } && \
                   sudo chmod 600 "$APP"/tuya-*.json "$APP"/devices.json "$APP"/tinytuya.json 2>/dev/null; echo "Smart Life devices saved." ;;
  start)           sudo systemctl restart familychat-bridge && echo started ;;
  stop)            sudo systemctl stop familychat-bridge && echo stopped ;;
  status)          systemctl status familychat-bridge --no-pager ;;
  log)             journalctl -u familychat-bridge -n 100 --no-pager -f ;;
  *) echo "usage: familychat-bridge setup | check | pair-thermostat | smartlife-keys | start | stop | status | log"; exit 1 ;;
esac
CMD
chmod 755 /usr/local/bin/familychat-bridge

say "Installed."
if grep -q '^FC_HUB_TOKEN=' "$APP_DIR/.env"; then
  echo "Settings found. Restarting the bridge…"; systemctl restart familychat-bridge
else
  echo "Next:  familychat-bridge setup   (then pair devices and run  familychat-bridge check)"
fi
