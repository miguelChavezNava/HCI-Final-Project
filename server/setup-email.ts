/**
 * One-time email setup for the SameHand event server.
 *
 *   node server/setup-email.ts          ask for the account, send a test email, save it
 *   node server/setup-email.ts --test   send a test email with the saved settings
 *
 * Saves .env.samehand.local in the project folder (git-ignored by the `.env*` rule, readable
 * only by you). The event server reads it at start and then emails every visitor their group
 * automatically. Needs Node 22.18+ (runs TypeScript directly).
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { mailConfigFrom, sendMail, type MailConfig } from "./mailer.ts";

const ENV_FILE = path.resolve(process.cwd(), ".env.samehand.local");

const PROVIDERS: Record<string, { host: string; port: number; help: string }> = {
  gmail: {
    host: "smtp.gmail.com",
    port: 465,
    help: "Gmail: turn on 2-Step Verification, then create an App password at https://myaccount.google.com/apppasswords (16 letters).",
  },
  outlook: {
    host: "smtp.office365.com",
    port: 587,
    help: "Outlook/Office 365 needs STARTTLS on port 587, which this sender doesn't support. Use a Gmail account instead.",
  },
};

/* ------------------------------------------------------------- prompts */

const lines: string[] = [];
let waiting: ((line: string) => void) | null = null;
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => (waiting ? (waiting(line), (waiting = null)) : lines.push(line)));

function nextLine(): Promise<string> {
  const queued = lines.shift();
  return queued !== undefined ? Promise.resolve(queued) : new Promise((r) => (waiting = r));
}

async function ask(question: string, fallback = ""): Promise<string> {
  process.stdout.write(`${question}${fallback ? ` [${fallback}]` : ""}: `);
  const answer = (await nextLine()).trim();
  return answer || fallback;
}

/** Reads a password without showing it (when run in a real terminal). */
async function askSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY) return ask(question);
  process.stdout.write(`${question}: `);
  rl.pause();
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve) => {
    let value = "";
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.off("data", onData);
          process.stdout.write("\n");
          rl.resume();
          return resolve(value.trim());
        }
        if (ch === "\u0003") process.exit(1); // Ctrl-C
        if (ch === "\u007f") value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

/* --------------------------------------------------------------- helpers */

function readEnvFile(): Record<string, string> {
  if (!fs.existsSync(ENV_FILE)) return {};
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const quote = (v: string) => (/[\s#"'<>]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v);

async function sendTest(config: MailConfig, to: string) {
  await sendMail(config, {
    to,
    subject: "SameHand email is set up ✓",
    text: "This is a test from the SameHand event server. Visitors will get their group by email like this.",
    html: "<p>This is a test from the <strong>SameHand</strong> event server.</p><p>Visitors will get their group by email like this.</p>",
  });
}

/* ------------------------------------------------------------------ main */

async function main() {
  if (process.argv.includes("--test")) {
    const config = mailConfigFrom(readEnvFile());
    if (!config) throw new Error(`No email settings in ${ENV_FILE}. Run: node server/setup-email.ts`);
    const to = await ask("Send the test email to", config.user ?? "");
    await sendTest(config, to);
    console.log(`✓ Sent to ${to}. Check the inbox (and spam).`);
    return;
  }

  console.log("SameHand email setup — visitors get their group by email from this account.\n");
  console.log("Tip: use a team Gmail account made for the event, not a personal one.\n");

  const provider = (await ask("Provider: gmail or other", "gmail")).toLowerCase();
  let host: string;
  let port: number;
  let secure = true;
  if (PROVIDERS[provider]) {
    ({ host, port } = PROVIDERS[provider]);
    console.log(`\n${PROVIDERS[provider].help}\n`);
    if (provider === "outlook") process.exit(1);
  } else {
    host = await ask("SMTP host (SSL/TLS)");
    port = Number(await ask("SMTP port", "465"));
    secure = (await ask("Use SSL/TLS (yes/no)", "yes")).toLowerCase().startsWith("y");
  }

  const user = await ask("Email address that sends the emails");
  if (!user.includes("@")) throw new Error("That isn’t an email address.");
  const pass = (await askSecret(provider === "gmail" ? "App password (hidden while typing)" : "Password (hidden)")).replace(
    /\s+/g,
    "",
  );
  const name = await ask("Sender name", "SameHand");
  const from = `${name} <${user}>`;

  const config: MailConfig = { host, port, user, pass, from, secure };
  console.log(`\nSending a test email to ${user} …`);
  try {
    await sendTest(config, user);
  } catch (e) {
    console.error(`\n✗ ${e instanceof Error ? e.message : e}`);
    if (provider === "gmail")
      console.error(
        "  Check: 2-Step Verification is on, you used an App password (not your normal password), and the address is right.",
      );
    console.error("  Nothing was saved. Run the setup again.");
    process.exit(1);
  }

  const content = [
    "# SameHand event email (created by server/setup-email.ts). Git-ignored — never commit this file.",
    `SAMEHAND_SMTP_HOST=${host}`,
    `SAMEHAND_SMTP_PORT=${port}`,
    `SAMEHAND_SMTP_USER=${user}`,
    `SAMEHAND_SMTP_PASS=${quote(pass)}`,
    `SAMEHAND_SMTP_FROM=${quote(from)}`,
    ...(secure ? [] : ["SAMEHAND_SMTP_SECURE=false"]),
    "",
  ].join("\n");
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });
  console.log(`✓ Test email sent and settings saved to ${path.basename(ENV_FILE)}.`);
  console.log("  Restart the event server. #/host will say “Email is on”, and groups are emailed automatically.");
}

main()
  .catch((e) => {
    console.error(`✗ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
