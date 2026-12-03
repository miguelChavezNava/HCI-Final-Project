# SameHand user testing guide

Run 2–3 people through the whole experience before the showcase, and use the same steps at the
showcase if you collect evaluation data there.

## Setup (10 minutes)

1. Start the event prototype (`npx vite --config vite.samehand.config.ts`).
2. Put `#/welcome` (the join QR) on a screen. Set up email (README → Email) if you want to test it.
3. On `#/host`, set **Ideal group size** to 3, or add a few demo people *after* testers are scanned
   so they land in a group with others.
4. Hide the hunt items in a small area.
5. Have one teammate run `#/scan` and one observe with this sheet.

## Script (read aloud)

> Thanks for trying our prototype. SameHand is meant to make it easier to start a first
> conversation with new people, especially for international students. You'll join on your phone,
> make a short profile, scan your hand, meet a small group of people with similar hand sizes, and do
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
| 1 | Join from the QR code and make a profile | Shared after looking at the preview | Fields skipped; edits after preview; worries about the email |
| 2 | Get your hand scanned | Phone shows "Finding your group…" | Hesitation before the scan; questions about data |
| 3 | Find out who is in your group and something you could talk about | Names one member and one topic | Phone or email? Did they open a member profile? |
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

- From `#/host` → **Download anonymous CSV**: minutes from joining to ready (profile + scan), icebreakers asked
  vs passed, items found and whether each group claimed the prize.
- From your notes: task completion, times, and quotes for each participant.
- Afterwards, press **Delete all data** on `#/host`.

Record each design change as: *evidence → user need → design response → validation question*.
