# SameHand

[Open the live presentation app](https://drainage-retailers-municipal-diagram.trycloudflare.com/)

SameHand connects a HandPrint RFID slider to a participant's check-in, profile and group. The station prepares a QR automatically from a fresh stable tag range; scanning saves the assigned estimate and opens the profile flow. Guests can also join without a hand measurement.

The presentation link is a temporary HTTPS tunnel to the station laptop. The laptop must remain awake and online; the address can change if the tunnel is restarted. It uses a separate public-demo database, with facilitator sign-in required. No previous local participant records were imported.

## Run the station

Use the prepared presentation kit's **Start SameHand.cmd** on the configured laptop. **Start Public SameHand.cmd** starts or reuses a public presentation link; its verified Cloudflare client belongs in `Tools/cloudflared.exe`. The public link is written to `Web/presentation-data/public-url.txt`. The facilitator passcode is kept in the ignored local `Web/presentation-data/public.private.json` file. Do not commit or share that file.

For source development, use the pinned Node/pnpm toolchain, install dependencies from the lockfile, run `npm test` and `npm run build`. `node server/index.js` serves the frontend and API together. The Windows reader and vendor SDK stay on the station laptop.

## Measurement status

The reader detects the copper slider's tag range. The whole-millimetre value inside that range is a labelled random prototype estimate, not a precise physical measurement. The saved 135/160 mm anchors and additional extrapolated bands remain unvalidated. The UI shows inches and millimetres and preserves this provenance with the check-in.

The actual M6e → station QR → profile flow was tested, including a saved 148 mm estimate within its 147.5–172.5 mm band. Phone access over the original workshop LAN failed, so the public HTTPS link avoids that LAN route. Reception, slider alignment and a separate-phone scan still need to be checked at the presentation setup.

See [integration details](HANDPRINT_INTEGRATION.md) and [permanent Node hosting instructions](deploy/README.md). GitHub Pages alone cannot run this app's Node API; permanent hosting requires an HTTPS Node runtime and durable storage.
