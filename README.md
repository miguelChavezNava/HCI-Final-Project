# SameHand

[Try our Demo!](https://miguelchaveznava.github.io/SameHand-Demo)


**How to run SameHand**

One-time setup
Install Node.js 22 (nodejs.org) and pnpm (npm install -g pnpm).

Open a terminal in the project folder and run:

pnpm install

Run it

pnpm build

pnpm start

Then open http://localhost:3000 in your browser. Keep the terminal open while you use the site. Stop it with Ctrl + C.

If you change any code, stop the site, run pnpm build again, and start it again.

The two parts of the site
Visitor pages: http://localhost:3000
Facilitator dashboard: http://localhost:3000/#/dev

On the dashboard, use Open QR screen to check in a guest. Type their hand length, or leave it empty for a random one. Then create groups once people have finished their profiles. If the browser asks for a passcode, the default is samehand (it's in server/config.json). On the computer running the site, it usually doesn't ask.

Let phones join

Put the phones on the same Wi-Fi as the computer. The QR screen detects the computer's address and puts it in the code. Visitors scan it, and their phone opens the site already checked in.

If the phones can't connect, use a phone hotspot, or a tunnel like Cloudflare Tunnel. Before using a tunnel, set localAccessWithoutPasscode to false in server/config.json.
