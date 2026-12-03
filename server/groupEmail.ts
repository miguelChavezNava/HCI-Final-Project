/** The email each visitor gets when they are put in a group. */
import { GROUP_COLOR_NAMES, GROUP_COLORS, HUNT_ITEMS } from "../src/samehand/content";
import type { Group, Person } from "../src/samehand/storeCore";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function groupEmail(me: Person, group: Group, members: Person[], link: string | null) {
  const colorName = GROUP_COLOR_NAMES[GROUP_COLORS.indexOf(group.color)] ?? "";
  const others = members.filter((m) => m.id !== me.id);
  const line = (m: Person) => `${m.name ?? m.id}${m.interests ? ` — likes ${m.interests}` : ""}`;

  const subject = `SameHand: you’re in ${group.label}!`;
  const text = [
    `Hi ${me.name ?? "there"},`,
    "",
    `You’re in ${group.label}${colorName ? ` (${colorName} sign)` : ""}. Meet your group at the ${group.label} sign in the activity area.`,
    "",
    "Your group:",
    ...members.map((m) => `  • ${line(m)}${m.id === me.id ? " (you)" : ""}`),
    "",
    `Together you’ll do a photo scavenger hunt: find ${HUNT_ITEMS.map((i) => i.label.toLowerCase()).join(", ")} — and look out for the chameleon!`,
    link ? `Open your group page (on the event Wi-Fi): ${link}` : "Your phone page shows the same information.",
    "",
    "Have fun! — The SameHand team",
    "",
    "Your hand measurement and profile are deleted when the event ends.",
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f6f3e9;font-family:Arial,Helvetica,sans-serif;color:#1f3b33">
<div style="max-width:520px;margin:0 auto;padding:28px 22px">
  <p style="color:#d84528;font-weight:bold;letter-spacing:1px;margin:0">SAMEHAND</p>
  <h1 style="color:#110e94;font-size:28px;margin:8px 0 16px">Hi ${esc(me.name ?? "there")}, you’re in ${esc(group.label)}!</h1>
  <div style="background:${group.color};color:#fff;border-radius:14px;padding:18px 20px;font-size:26px;font-weight:bold">
    ${esc(group.label)}<span style="display:block;font-size:14px;font-weight:normal">Meet at this ${esc(colorName.toLowerCase())} sign in the activity area</span>
  </div>
  <h2 style="color:#110e94;font-size:17px;margin:22px 0 8px">Your group</h2>
  <ul style="padding-left:18px;margin:0;line-height:1.6">
    ${members.map((m) => `<li>${esc(line(m))}${m.id === me.id ? " <em>(you)</em>" : ""}</li>`).join("")}
  </ul>
  ${others.length === 0 ? `<p>You’re the first in this group — others will join you soon.</p>` : ""}
  <h2 style="color:#110e94;font-size:17px;margin:22px 0 8px">What’s next</h2>
  <p style="line-height:1.5;margin:0">A photo scavenger hunt together: find ${esc(HUNT_ITEMS.map((i) => i.label.toLowerCase()).join(", "))} — and look out for the chameleon. Then claim your prize at the table.</p>
  ${link ? `<p style="margin:22px 0"><a href="${esc(link)}" style="background:#d84528;color:#fff;text-decoration:none;padding:12px 18px;border-radius:999px;font-weight:bold">Open my group page</a></p><p style="font-size:12px;color:#52695f">The link works on the event Wi-Fi.</p>` : ""}
  <p style="font-size:12px;color:#52695f;margin-top:28px">Your hand measurement and profile are deleted when the event ends.</p>
</div></body></html>`;

  return { subject, text, html };
}

export function testEmail() {
  return {
    subject: "SameHand test email",
    text: "Email is working. Visitors will get their group by email.",
    html: "<p>Email is working. Visitors will get their group by email.</p>",
  };
}
