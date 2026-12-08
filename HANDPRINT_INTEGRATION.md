# SameHand + HandPrint: automatic hand station

The reader supplies a coarse tag category and its model range. SameHand now chooses one whole-millimetre value inside that range for each check-in, instead of giving everyone the midpoint. The choice is uniform random and explicitly labelled as a simulated within-range estimate. It does not add position sensing or establish hand-measurement accuracy.

For example, the two-exposed-tag category maps to 147.5-172.5 mm. Possible assigned values are the whole numbers 148 through 172 mm. Different people can receive different values in the same range; random values can also coincide. The 160 mm category midpoint is retained separately in the saved metadata.

## Operator flow

Double-click Start SameHand.cmd. It opens http://127.0.0.1:3004/#/station and connects the single USB reader in the background. Set the slider at the middle fingertip with the wrist at zero, then lift the hand without moving the slider. A fresh stable reading automatically prepares the number and station QR. Scanning it saves that exact value to a new personal check-in and opens the original SameHand profile flow on the phone. The station prepares the next check-in automatically. Phones must reach the laptop on the same network unless the hosted mode is configured.

The QR scan identifies a new guest; RFID detects the copper slider's category and cannot identify a hand arriving or a person changing. No record is saved merely because the slider is stationary. Polling and station reload do not reroll a value. A brief reception loss hides it; returning to the same range during that check-in restores it. Each range has one assignment per check-in. A claim consumes its QR, with idempotent recovery for the same phone's retry. A second phone must scan the new station QR. The facilitator's older manual Capture/New code flow remains available as a fallback and suspends the automatic station until it is reopened.

Station QR tickets last up to two minutes. A brief fresh RF interruption hides the number while retaining the same scannable ticket; the phone waits up to eight seconds for a new stable reading of that same range. It never saves the earlier stale reading. Changed source sessions, changed ranges, expired/stale data, Pause and consumed codes still reject the claim. Local station screens refresh the phone network address every five seconds so a Wi-Fi change does not leave the previous address encoded in the QR.

Ruler entry (inches or mm) remains available and is not randomized. Anyone can join without a hand measurement.

## What the range means

The controller keeps the original two anchors: 4 covered tags = 135 mm; 5 covered = 160 mm. The approximate scale assumes 25 mm per tag step. Midpoints for 6, 5, 4, 3, 2, 1 exposed tags are 60, 85, 110, 135, 160, 185 mm. A half-step model band surrounds each midpoint. Additional bands are extrapolations and the 135 mm anchor retains its original unit assumption. None of these bands is a verified accuracy/confidence interval.

The assigned value is a simulation within this model band, not evidence of where a particular hand lies inside it. Within-range ordering in SameHand grouping is therefore randomized, while the ordering of distinct non-overlapping ranges is retained. No scientific precision claim is made. Hand sizes outside the readable scale, missing top tag, all-open/all-quiet states, internal gaps, unstable patterns and stale RF data do not produce a new capturable automatic value.

## Provenance and capture rules

The server performs the choice after a valid stable reading becomes ready. The browser submits capture/session IDs, not a chosen number. Capture consumes the session; stale or duplicate IDs are rejected. The value is sampled using Node's built-in crypto.randomInt over inclusive whole-mm bounds inside the model range. No seed, retry backlog or changing random number stream is shown to users.

Each sampled capture saves estimatedLengthMm, approximateBandMm, tagBandMidpointMm, simulatedWithinBand=true, valueSource=uniform_within_tag_band, method=within_band_sample and bandMethod=linear_tag_scale. mode remains prototype-estimate and validationStatus remains not_validated. The RF/calibration/layout/profile IDs and extrapolation flag remain attached. intervalMm stays null because no verified accuracy interval exists.

HANDPRINT_SAMPLE_WITHIN_BAND=1 enables sampling in SameHand; the v5 launcher sets it with HANDPRINT_AUTOMATIC_STATION=1 and HANDPRINT_AUTO_CONNECT=1. The v3 local controller still outputs the category midpoint/range, and the Windows SDK remains the only USB owner. Existing RF registration, saved anchor values, temperature limits and transmit power are unchanged. Code for the deterministic midpoint and strict geometry modes remains available; sampling defaults off unless enabled.

## Local presentation

The v5 launcher checks the matching app version and sampling configuration. Presentation records persist in Web/presentation-data/participants.json. A local QR uses the laptop's reachable network address; a phone cannot use localhost. The participant welcome text explains that prototype values can be randomly assigned within a range. A station claimant sees their own saved estimate; other participants' numeric measurements are not exposed in visitor responses. Facilitator telemetry is collapsed under Reader diagnostics and controls.

The existing thermal policy remains warning 60 C, stop 70 C, restart at 55 C or below, with stale/missing temperature feedback stopping RF. Initial USB arrival may connect automatically. Manual Pause and thermal stops are persisted and latched; cooling or a process restart does not silently resume RF. The facilitator can explicitly reconnect after the native safety policy allows it. Multiple USB serial ports wait for facilitator selection rather than repeatedly trying connections.

## Hosted mode

The complete app requires a Node server, not the original static-only frontend. deploy/README.md and deploy/environment.example describe the single-origin HTTPS runtime with durable storage. Remote mode refuses local administrator bypass and requires a facilitator passcode plus a private device token. The Windows relay sends fresh, ordered, temperature-checked slider data outbound over HTTPS, without raw EPCs or participant profiles. Reader control requests return over that connection. The standalone agent stays hidden; private setup is performed once with presentation/configure-cloud.ps1. Hosting and a real reader/phone check are required before claiming a public deployment is live.

## Verification

npm test covers range bounds, distinct check-ins, per-person stability through polling/reception loss/returning to a range, consumed captures, persistence, QR identity, source provenance, stale data and existing controller/authorization checks. Tests use isolated synthetic fixtures and temporary databases. These software tests do not validate physical accuracy. No live M6e test is claimed when the reader is unavailable.

The prepared delivery includes its source patch. Repository identity remains termias19. Older kits are preserved. Software tests do not establish physical accuracy or confirm a public deployment.
