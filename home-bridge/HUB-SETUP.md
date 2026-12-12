# Setting up the home hub

The hub is a small always-on computer at home. It talks to the alarm, cameras, thermostat and
Smart Life devices on your home network, and keeps the FamilyChat **Home** tab up to date.
It only makes outgoing connections: nothing at home is opened to the internet.

Time needed: about an hour, most of it waiting for downloads.

---

## What you need

| Item | Notes |
|---|---|
| **Raspberry Pi 5** (4 GB is plenty) with its official power supply, a case and a 32 GB+ microSD card | Or any mini PC / old laptop that can run Debian or Ubuntu. Plug it into the router with a network cable if you can. |
| **Envisalink EVL-4** | For the DSC alarm. Wired to the alarm panel and to the router. Ask an alarm installer if you're not comfortable opening the panel. |
| A computer to set up the SD card | Your Windows PC is fine. |

Already have: Tapo camera, ecobee Essential, Smart Life devices. (Cync: see the end.)

---

> **Using a Windows PC instead of a Raspberry Pi?** Do step 1, then follow
> [Windows PC instead of a Pi](#windows-pc-instead-of-a-pi) at the end instead of steps 2–3.
> Every other step is the same: run the `familychat-bridge` commands in a PowerShell window opened
> with **Run as administrator**.

## 1. Give every device a fixed address (router)

In your router's settings, find **DHCP reservation** (sometimes "static lease" or "address reservation")
and reserve an address for each of these, so they never change:

- the hub computer
- the Envisalink
- each Tapo camera
- the ecobee (not strictly needed, but it helps)
- each Smart Life device (helps a lot)

Write the addresses down; setup asks for them.

## 2. Prepare the Raspberry Pi

1. Install **Raspberry Pi Imager** on your PC (raspberrypi.com/software).
2. Choose **Raspberry Pi OS Lite (64-bit)**.
3. Click the settings (gear) before writing: set a hostname `familyhub`, a username and a strong
   password, your Wi-Fi (if not using a cable), and **enable SSH**.
4. Write the card, put it in the Pi, power it on, wait 2 minutes.
5. From your PC: `ssh yourname@familyhub.local`

## 3. Copy the bridge onto the Pi

On your Windows PC (PowerShell), from the `family-chat` folder:

```powershell
tar --exclude=node_modules --exclude=.env -czf home-bridge.tgz home-bridge
scp home-bridge.tgz yourname@familyhub.local:~
```

On the Pi:

```bash
tar xzf home-bridge.tgz && cd home-bridge && sudo bash install.sh
```

This installs everything, creates a locked-down `familychat` service that starts on boot and
restarts itself if it ever crashes, and adds the `familychat-bridge` command.

## 4. Add the hub in FamilyChat

On your phone (owner account): **Home tab → Add hub**. It shows a token **once**:
tap **Share / copy** and send it to yourself somewhere private (not a family chat).

## 5. Run setup

```bash
familychat-bridge setup
```

It asks for: the hub token, the Envisalink address + password + a DSC user code for disarming,
zone names, the Tapo camera addresses + camera account, and optional rooms. Press Enter to skip
anything you don't have yet. Run it again any time to change something.

**Tapo camera account**: in the Tapo app → the camera → Settings → Advanced settings →
**Camera account**. Make a username + password just for this. (Battery models C410/C420/C425/D230
can't be used this way.)

**Envisalink password**: its default is `user`. Change it on the Envisalink's own web page
(open its address in a browser) and use the new one here.

## 6. Pair the ecobee

1. If the ecobee is in **Apple Home**, remove it there first (it can only belong to one controller).
2. Find its **HomeKit code** (8 digits, like 123-45-678): on the thermostat screen when HomeKit
   pairing is available, or on the HomeKit card that came in the box.
3. On the Pi:

```bash
familychat-bridge pair-thermostat
```

Pick the thermostat from the list, type the code, give it a name and room.

## 7. Add the Smart Life devices

Smart Life devices need a "local key" each, fetched once from Tuya:

1. Create a free account at **iot.tuya.com**, create a Cloud project (any name, your region),
   and on the project's **Devices** tab **link your Smart Life app account** (it shows a QR code
   to scan from the Smart Life app). Note the project's **Access ID** and **Access Secret**.
   Full illustrated steps: github.com/jasonacox/tinytuya (section "Setup Wizard").
2. On the Pi:

```bash
familychat-bridge smartlife-keys
```

Paste the Access ID / Secret when asked, and say **yes** to scanning the network.
Rooms for Smart Life devices: run `familychat-bridge setup` again (rooms question).

The free Tuya project expires after a while; that's fine: it's only needed when you add a device
or re-pair one in the Smart Life app (its key changes). Then run this step again.

## 8. Check everything, then start

```bash
familychat-bridge check
familychat-bridge start
```

`check` tests every connection and says plainly what's wrong (wrong password, camera off,
thermostat needs pairing again…). It never arms, switches or changes anything.

Then open the **Home** tab: the hub shows online and your devices appear within a few seconds.
Set your own **security PIN** there (needed to disarm and unlock from the app).

---

## Everyday commands

| Command | What it does |
|---|---|
| `familychat-bridge status` | Is it running? |
| `familychat-bridge log` | Live log (Ctrl+C to leave) |
| `familychat-bridge check` | Test all connections (stops the bridge; `start` afterwards) |
| `familychat-bridge start` / `stop` | Start / stop |
| `familychat-bridge setup` | Change settings |

**Updating** the bridge: copy a new `home-bridge.tgz` across and run `sudo bash install.sh`
again: settings, pairings and keys are kept.

## If something goes wrong

| You see | Do this |
|---|---|
| Home tab: hub **offline** | Pi has power and network? `familychat-bridge status` / `log` |
| Bridge log: *hub token was rejected* | The hub was removed in the app. Add it again (step 4), run setup with the new token, `start`. |
| Alarm: *refused the password* | Envisalink password changed: run setup again. |
| Alarm: *can't reach the Envisalink* | Its power/cable, or its address changed (step 1). |
| Camera: *refused the login* | Wrong **camera account** (not your TP-Link login). |
| Thermostat: *pair again* | It was reset or added to Apple Home: step 6 again. |
| Smart Life: *local key is probably wrong* | The device was re-paired in Smart Life: step 7 again. |

## Security notes

- The hub token, alarm code, camera password, thermostat pairing and Smart Life keys stay on the
  Pi in `/opt/familychat-bridge`, readable only by the `familychat` service. They are never sent
  to FamilyChat.
- Disarming from the app always needs your personal 6-digit security PIN; 5 wrong tries lock it
  for 15 minutes and alert the adults.
- Children's accounts can't see or use the Home tab.
- Keep the Pi's own login password strong, and don't forward any router ports to it.

## Cync lights

Not connected to the hub yet. First run the test in the app: **Home tab → Connect Cync lights
(test)**. If it lists your lights, switching them will run on FamilyChat's server (no hub needed).

---

## Windows PC instead of a Pi

Any Windows 10/11 PC that stays on and is plugged into the router (a cable is best). The bridge uses
about 100 MB of memory and almost no CPU, so the PC can still be used for other things.

1. Copy the `home-bridge` folder to the PC (USB stick, or from GitHub).
2. Open **PowerShell as administrator** (Start → type PowerShell → right-click → Run as administrator), then:

```powershell
cd C:\path\to\home-bridge
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
```

   It installs Node.js and Python if they're missing, copies the bridge to
   `C:\ProgramData\FamilyChatBridge` (readable only by administrators), starts it at boot as a hidden
   background task that restarts itself after a crash, lets it find devices on your **Private** home
   network, and stops the PC going to sleep while plugged in.
3. Close that window, open a **new** administrator PowerShell, and carry on from **step 4** above
   (`familychat-bridge setup`, `pair-thermostat`, `smartlife-keys`, `check`, `start`).

Good to know on Windows:
- Your home network must be set to **Private** (Settings → Network & internet → your connection),
  or the thermostat and Smart Life devices can't be found. The installer warns you if it's Public.
- The bridge runs without anyone logged in. Windows Update restarts are fine: it starts again on its own.
- Log file: `C:\ProgramData\FamilyChatBridge\logs\bridge.log` (`familychat-bridge log` shows it live).
- To update: copy the new `home-bridge` folder over and run `install-windows.ps1` again; settings,
  pairings and keys are kept.
- To remove: `familychat-bridge stop`, then delete the "FamilyChat Bridge" task in Task Scheduler and the
  `C:\ProgramData\FamilyChatBridge` folder.
