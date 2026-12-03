# SameHand

An interactive experience that helps international students (and anyone who wants to meet people
from other backgrounds) start a first conversation. Visitors scan their hand, make a short profile
on their phone, are grouped with people who have similar hand sizes, and do a photo scavenger hunt
together.

This repo holds two apps side by side:

| | Start it with | What it is |
|---|---|---|
| **Original Figma prototype** | `pnpm dev` → http://localhost:8443 | The hi-fi prototype pages and the first facilitator dev screen (`#/dev`). Unchanged. |
| **SameHand event prototype** | `npx vite --config vite.samehand.config.ts` → http://localhost:8443 | The working version for the showcase: real check-ins, phones, groups and the hunt. Everything lives in new files (`samehand.html`, `src/samehand/`, `server/`, `vite.samehand.config.ts`). |

## Run the event prototype

```bash
pnpm install          # first time only
npx vite --config vite.samehand.config.ts
```

Vite prints a **Network** address such as `http://10.44.143.213:8443`. Phones use that address
(it is built into every QR code automatically).

| Screen | Where | Who |
|---|---|---|
| `#/scan` | Laptop next to the hand scanner | Demonstrator |
| `#/host` | Facilitator laptop (or the same one, another tab) | Facilitator |
| `#/print` | Print once before the event | Anyone |
| `#/check` | Any phone on the event Wi-Fi | Facilitators, before doors open |
| `#/p/P-007` → `#/` → `#/create` → `#/profile` → `#/group` → `#/activity` | Visitor's phone, opened from the QR code | Visitors |

### The visitor flow (the four user tasks)

1. **Scan the hand.** The scan station says what is measured, why, who sees it and how long it is
   kept *before* the scan. Then ready → scanning → success (personal QR code) or failed (retry/exit).
2. **Profile.** Only a name is required. The visitor previews exactly what their group will see,
   then shares it. Nothing is sent before "Share".
3. **Group.** The waiting page updates by itself. Once grouped, it shows the group sign colour, how
   the group was formed (hand size), members' profiles, and "You both like …" for shared interests.
4. **Activity.** Optional icebreakers (Next / Pass / Back), then the shared photo scavenger hunt: toy
   car, rubber duck, doll, keychain, sports ball, plus the bonus chameleon. The whole group shares one
   checklist. When all five are found, the group claims its prize at the table.

Every visitor page has **"Leave quietly & delete my data"**.

### Getting the hand measurement in

The scan station accepts a measurement in any of these ways:

- a reader that acts like a keyboard types the length in inches and presses Enter (e.g. `7.4⏎`);
- the demonstrator types it in the field and presses **Record scan**;
- code running in the page calls `window.samehandScan(lengthInches, widthInches?)`.

## Event-day checklist

**Before doors open**
- [ ] Start the event server on the laptop. Keep the laptop plugged in and awake.
- [ ] Open `#/check` on 2 phones (scan the QR code on `#/host`). Both must say *"This phone is connected."*
      If not, see **Network** below.
- [ ] Print `#/print`: the table poster, the hunt checklist, and one sign per group. Put the signs
      around the activity area.
- [ ] Hide the five hunt items and the chameleon; write down where on the checklist.
- [ ] Open `#/scan` on the scanner laptop and `#/host` on the facilitator screen.
- [ ] Rehearsal: **Add 8 demo people** on `#/host`, group them, then **Delete all data**.

**Each round**
1. Usher brings people in; presenter explains the experience.
2. Demonstrator runs `#/scan` for each person; they scan the QR code with their phone.
3. Facilitator watches **Ready to group** on `#/host`, then presses **Group N new arrivals**
   (4 per group works well). Phones switch to their group by themselves.
4. Groups meet at their colour sign, do the hunt, and come back to claim the prize. `#/host`
   shows each group's progress and when it claims.
5. Latecomers: press **+ G0x** next to their name to add them to the closest group still hunting,
   or include them in the next round.
6. Reset the hunt items for the next round.

**After the event**
- [ ] On `#/host`, **Download anonymous CSV** (for the evaluation).
- [ ] Then **Delete all data (end of event)**. This deletes every hand measurement and profile,
      as promised to visitors.

## Network

Phones must reach the laptop over the local network.

- Use the same Wi-Fi for the laptop and the phones.
- Many campus networks block devices from talking to each other. If `#/check` fails, turn on a
  **phone hotspot**, connect the laptop to it, restart the server, and put the hotspot name on the
  table poster.
- On macOS, allow incoming connections for Node when asked.
- If a phone loses connection, its page shows a red banner and reconnects by itself.

Without the server (e.g. a static build), the prototype falls back to single-device mode and keeps
data in that browser only. That mode is good for demos, but phones can't join.

## Privacy

- Only hand length (and width, if the scanner sends it) is recorded. No photos of hands.
- Profiles: only a name is required. Visitors only see profiles of their own group.
- Hunt photos stay on the visitor's phone and are never uploaded.
- Data is kept on the event laptop in `server/.data/` (git-ignored) and removed by
  **Delete all data**, by **Leave quietly**, or by removing a person on `#/host`.
- The evaluation CSV has no names or profile text.

## Changing content

Edit `src/samehand/content.ts` to change the hunt items, the bonus, group colours, icebreaker
questions, or the prize wording. No screen code needs to change.

## Code map

```
samehand.html                 entry page for the event prototype
vite.samehand.config.ts       reuses vite.config.ts and adds the event server
server/storePlugin.ts         GET /api/state, POST /api/op (shared state for all devices)
src/samehand/
  storeCore.ts                state, operations and hand-size grouping (shared by browser + server)
  store.ts                    useStore() / dispatch() in the browser
  content.ts                  hunt items, colours, icebreakers, prize text
  App.tsx                     routes
  ScanStation.tsx             Task 1
  ProfileFlow.tsx             welcome, profile, preview, waiting (Task 2)
  GroupFlow.tsx               group, member profiles, icebreakers (Task 3, 4)
  Hunt.tsx                    scavenger hunt + prize (Task 4)
  HostDashboard.tsx           facilitator dashboard
  EventTools.tsx              connection check + print kit
  vendor/qrcode.js            qrcode-generator (MIT), vendored
docs/user-testing.md          how to run the user evaluation
```

## Team

Miguel (main presenter) · Savannah (monitor/facilitator) · Ermias (usher, hardware) · Mingke
(demonstrator)
