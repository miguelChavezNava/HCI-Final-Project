# SameHand

An interactive experience that helps international students (and anyone who wants to meet people
from other backgrounds) start a first conversation. Visitors scan their hand, make a short profile
on their phone, are grouped in real time with people who have similar hand sizes (and get their
group by email), and do a photo scavenger hunt together.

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
| `#/welcome` | Projector / big screen at the entrance: the **join QR code** + live counts | Everyone |
| `#/scan` | Laptop next to the hand scanner | Demonstrator |
| `#/host` | Facilitator laptop (or the same one, another tab) | Facilitator |
| `#/print` | Print once: poster (with the join QR), hunt checklist, group signs | Anyone |
| `#/check` | Any phone on the event Wi-Fi | Facilitators, before doors open |
| `#/join` → `#/` → `#/create` → `#/profile` → `#/group` → `#/activity` | Visitor's phone, opened from the join QR | Visitors |

### The visitor flow

1. **Join.** Scan the QR code on the big screen (or the printed poster). The phone gets a code such
   as **P-007** and a secret that only this phone knows.
2. **Profile.** Name and email are required, everything else is optional. The visitor previews
   exactly what their group will see, then shares it. The email is never shown to other visitors.
3. **Scan the hand.** The phone now shows a big **P-007**. At the scan table the demonstrator picks
   P-007 from the queue; the visitor reads what is measured, then places their hand.
   ready → scanning → done (or failed → retry/exit). The phone moves on by itself.
4. **Group, in real time.** As soon as 4 people with close hand sizes are ready (profile + scan),
   they become a group. Group numbers keep counting up all event (Group 01, 02, 03 …). Each person
   gets an **email** with their group number, sign colour and who is in it, and their phone switches
   to the group page.
5. **Activity.** Meet at the group's colour sign. Optional icebreakers, then the shared photo
   scavenger hunt: toy car, rubber duck, doll, keychain, sports ball, plus the bonus chameleon. The
   group shares one checklist. When all five are found, they come back and claim the prize.

Every visitor page has **"Leave quietly & delete my data"**.

### Who sees what

- **Visitors' phones** only receive their own record, their own group (members' names and the profile
  fields they chose to share) and their group's hunt. Never other people's emails, hand sizes, or the
  list of everyone. A phone can only change its own profile and its own group's hunt.
- **The event laptop** (pages opened on `localhost`) sees everything: `#/host` and `#/scan`.
  Scanning, grouping, settings, removing people and deleting data only work from the laptop.

### Real-time grouping (on `#/host`)

- **On by default.** Settings: ideal group size (4), smallest group (3), max wait (3 min).
- If someone has waited longer than the max wait, the people waiting form a smaller group (at least
  3), or, if fewer than 3 are waiting, join the open group with the closest hand sizes.
- **Group the N waiting now** groups everyone waiting immediately. Switch automatic grouping off to
  group by hand, round by round.
- Tabs: **Not grouped** (code, name, email, hand, status: writing profile / waiting for scan /
  ready, waiting N min) and **Grouped** (each group, its members, email status with **resend**,
  and its hunt progress / prize).

### Getting the hand measurement in

After picking the visitor, the scan station accepts a measurement in any of these ways:

- a reader that acts like a keyboard types the length in inches and presses Enter (e.g. `7.4⏎`);
- the demonstrator types it in the field and presses **Record scan**;
- code running in the page calls `window.samehandScan(lengthInches, widthInches?)`.

## Email

Once set up, the event server emails every visitor their group **automatically** the moment the
group forms. Nothing to press. It needs no extra package. Set it up once on the event laptop:

1. Use a team Gmail account for the event. Turn on **2-Step Verification**, then create an
   **App password** at https://myaccount.google.com/apppasswords. Google shows 16 letters.
2. In the project folder, run:

   ```bash
   node server/setup-email.ts
   ```

   It asks for the Gmail address and the app password (hidden while you type), sends a test email to
   that address, and only then saves `.env.samehand.local`. That file is git-ignored by the `.env*`
   rule and readable only by you, so the password never gets committed.
3. Restart the event server. `#/host` now says **Email is on**. To send another test email from the
   command line, run `node server/setup-email.ts --test`, or use **Send a test email** on `#/host`.

Without this file everything still works, but groups are only shown on phones.

<details><summary>Other providers / manual setup</summary>

Choose "other" in the setup, or write `.env.samehand.local` yourself. The server needs SSL/TLS from
the start (usually port 465):

```
SAMEHAND_SMTP_HOST=smtp.gmail.com
SAMEHAND_SMTP_PORT=465
SAMEHAND_SMTP_USER=yourteam@gmail.com
SAMEHAND_SMTP_PASS=abcdefghijklmnop
SAMEHAND_SMTP_FROM="SameHand <yourteam@gmail.com>"
```

Outlook / Office 365 (STARTTLS on port 587) isn't supported. Use Gmail.
</details>

## Event-day checklist

**Before doors open**
- [ ] Start the event server on the laptop. Keep the laptop plugged in and awake.
- [ ] Email: `node server/setup-email.ts` (once), restart, then **Send a test email** on `#/host`.
- [ ] Open `#/check` on 2 phones (QR under "Phone connection check" on `#/host`). Both must say
      *"This phone is connected."* If not, see **Network** below.
- [ ] Print `#/print`: the table poster (with the join QR), the hunt checklist, and one sign per
      group. Put the signs around the activity area.
- [ ] Hide the five hunt items and the chameleon; write down where on the checklist.
- [ ] Put `#/welcome` on the projector, `#/scan` on the scanner laptop and `#/host` on the
      facilitator screen.
- [ ] Rehearsal: **Add 8 demo people** on `#/host` (they get grouped at once), then **Delete all data**.

**During the event**
1. Usher points people to the big screen; they scan the join QR and write their profile.
2. Demonstrator: **Who's next?** → pick their code → they read the consent → scan.
3. Groups form by themselves and are emailed. Facilitator watches **Not grouped**; anyone waiting
   too long is grouped automatically (or press **Group now**).
4. Groups meet at their colour sign, do the hunt, and come back to claim the prize.
5. Reset the hunt items as needed.

**After the event**
- [ ] On `#/host`, **Download anonymous CSV** (for the evaluation; no names or emails).
- [ ] Then **Delete all data (end of event)**. This deletes every email, hand measurement and
      profile, as promised to visitors.

## Network

Phones must reach the laptop over the local network.

- Use the same Wi-Fi for the laptop and the phones.
- Many campus networks block devices from talking to each other. If `#/check` fails, turn on a
  **phone hotspot**, connect the laptop to it, restart the server, and put the hotspot name on the
  table poster.
- On macOS, allow incoming connections for Node when asked.
- If a phone loses connection, its page shows a red banner and reconnects by itself.

Without the server (e.g. a static build), the prototype falls back to single-device mode and keeps
data in that browser only. That mode is good for demos, but phones can't join and no email is sent.

## Privacy

- Only hand length (and width, if the scanner sends it) is recorded. No photos of hands.
- Email is only used to send the group, never shown to other visitors.
- Visitors only see their own group (see **Who sees what**).
- Hunt photos stay on the visitor's phone and are never uploaded.
- Data is kept on the event laptop in `server/.data/` (git-ignored) and removed by
  **Delete all data**, by **Leave quietly**, or by removing a person on `#/host`.
- The evaluation CSV has no names, emails or profile text.

## Changing content

Edit `src/samehand/content.ts` to change the hunt items, the bonus, group colours, icebreaker
questions, or the prize wording. No screen code needs to change.

## Code map

```
samehand.html                 entry page for the event prototype
vite.samehand.config.ts       reuses vite.config.ts and adds the event server
server/storePlugin.ts         GET /api/state, POST /api/op: shared state, who-sees-what, real-time grouping
server/mailer.ts              minimal SMTP sender (no dependency)
server/setup-email.ts         one-time email setup: asks, sends a test, saves .env.samehand.local
server/groupEmail.ts          the "you're in Group 03" email
src/samehand/
  storeCore.ts                state, operations and hand-size grouping (shared by browser + server)
  store.ts                    useStore() / dispatch() in the browser
  content.ts                  hunt items, colours, icebreakers, prize text
  App.tsx                     routes
  ScanStation.tsx             Task 1 (queue → consent → scan)
  ProfileFlow.tsx             welcome, profile, preview, waiting (Task 2)
  GroupFlow.tsx               group, member profiles, icebreakers (Task 3, 4)
  Hunt.tsx                    scavenger hunt + prize (Task 4)
  HostDashboard.tsx           facilitator dashboard
  EventTools.tsx              big welcome screen, connection check, print kit
  vendor/qrcode.js            qrcode-generator (MIT), vendored
docs/user-testing.md          how to run the user evaluation
```

## Team

Miguel (main presenter) · Savannah (monitor/facilitator) · Ermias (usher, hardware) · Mingke
(demonstrator)
