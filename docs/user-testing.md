# SameHand user testing guide

Run 2–3 people through the whole experience before the showcase, and use the same steps at the
showcase if you collect evaluation data there.

## Setup (10 minutes)

1. Start the event prototype (`npx vite --config vite.samehand.config.ts`).
2. On `#/host`, press **Add 8 demo people** so each tester lands in a group with others.
3. Hide the hunt items in a small area.
4. Have one teammate run `#/scan` and one observe with this sheet.

## Script (read aloud)

> Thanks for trying our prototype. SameHand is meant to make it easier to start a first
> conversation with new people, especially for international students. You'll scan your hand,
> make a short profile on your phone, meet a small group of people with similar hand sizes, and do
> a short scavenger hunt together.
>
> The scanner only records the length and width of your hand. Only the organizers can see it, and
> it is deleted at the end of the session; you can also delete it yourself at any time.
>
> We're testing the design, not you. Please think out loud, and tell us whenever something is
> unclear. You can stop at any time.

## Tasks (observe; help only if they are stuck for more than about 30 seconds)

| # | Task | Done when | Note any |
|---|---|---|---|
| 1 | Scan your hand and open your page | The phone shows "Your scan is done" | Hesitation before the scan; questions about data |
| 2 | Make a profile and share it with your group | Shared after looking at the preview | Fields skipped; edits after preview |
| 3 | Find out who is in your group and something you could talk about | Names one member and one topic | Did they open a member profile? |
| 4 | Start a conversation, then do the hunt with your group | Asks or answers one question; group claims the prize | Icebreaker used or passed (passing is fine) |

Record for each task: completed (yes / with help / no), time, and quotes.

## Questions after the session

1. Were the instructions clear about what you were doing and what information you were giving?
   Was it clear what your data was used for?
2. Was the website easy to navigate? Did it guide you through creating the profile, finding your
   group and doing the activity?
3. Do you feel this experience could help you start talking with people you have just met?
4. Was there any point where you were unsure what to tap next?
5. How did you feel about being grouped by hand size? Did the shared interests help?

## Data to report

- From `#/host` → **Download anonymous CSV**: minutes from scan to shared profile, icebreakers asked
  vs passed, items found and whether each group claimed the prize.
- From your notes: task completion, times, and quotes for each participant.
- Afterwards, press **Delete all data** on `#/host`.

Record each design change as: *evidence → user need → design response → validation question*.
