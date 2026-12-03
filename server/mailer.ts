/**
 * Minimal SMTP sender (no npm dependency) for the group emails.
 *
 * Configure it in `.env.samehand.local` at the project root (git-ignored by the
 * existing `.env*` rule):
 *
 *   SAMEHAND_SMTP_HOST=smtp.gmail.com
 *   SAMEHAND_SMTP_PORT=465
 *   SAMEHAND_SMTP_USER=yourteam@gmail.com
 *   SAMEHAND_SMTP_PASS=xxxx xxxx xxxx xxxx     (a Gmail "app password", not the login password)
 *   SAMEHAND_SMTP_FROM=SameHand <yourteam@gmail.com>
 *
 * Port 465 uses TLS from the start (Gmail, Outlook, most providers).
 * SAMEHAND_SMTP_SECURE=false allows a plain local test server.
 */
import net from "node:net";
import os from "node:os";
import tls from "node:tls";

export type MailConfig = {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
  secure: boolean;
};

export type Mail = { to: string; subject: string; text: string; html: string };

export function mailConfigFrom(env: Record<string, string | undefined>): MailConfig | null {
  const host = env.SAMEHAND_SMTP_HOST?.trim();
  const from = (env.SAMEHAND_SMTP_FROM ?? env.SAMEHAND_SMTP_USER)?.trim();
  if (!host || !from) return null;
  return {
    host,
    port: Number(env.SAMEHAND_SMTP_PORT ?? 465),
    user: env.SAMEHAND_SMTP_USER?.trim(),
    pass: env.SAMEHAND_SMTP_PASS?.replace(/\s+/g, ""), // Gmail shows app passwords with spaces
    from,
    secure: env.SAMEHAND_SMTP_SECURE !== "false",
  };
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const headerWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addressOf = (from: string) => from.match(/<([^>]+)>/)?.[1] ?? from;

function encodeFrom(from: string) {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? `${headerWord(m[1])} <${m[2]}>` : from;
}

/** Wraps base64 at 76 characters as MIME requires. */
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

function buildMessage(config: MailConfig, mail: Mail) {
  const boundary = `sh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const domain = addressOf(config.from).split("@")[1] ?? "samehand.local";
  return [
    `From: ${encodeFrom(config.from)}`,
    `To: <${mail.to}>`,
    `Subject: ${headerWord(mail.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@${domain}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(mail.text)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(mail.html)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** Sends one email. Rejects with the server's reply if anything goes wrong. */
export function sendMail(config: MailConfig, mail: Mail, timeoutMs = 20_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket: net.Socket = config.secure
      ? tls.connect({ host: config.host, port: config.port, servername: config.host })
      : net.connect({ host: config.host, port: config.port });

    let buffer = "";
    let waiting: ((reply: { code: number; text: string }) => void) | null = null;
    let done = false;

    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // After QUIT, close politely; on errors, drop the connection.
      if (error) socket.destroy();
      else socket.end();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error("Email server timed out")), timeoutMs);

    socket.setEncoding("utf8");
    socket.on("error", (e) => finish(e)); // ignored once the mail was accepted
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      // A full reply ends with a line "250 text" (code + space); "250-text" lines continue.
      const lines = buffer.split("\r\n");
      const last = lines.slice(0, -1).reverse().find((line) => /^\d{3}[ -]/.test(line));
      if (last && /^\d{3} /.test(last)) {
        const text = buffer.trim();
        buffer = "";
        waiting?.({ code: Number(last.slice(0, 3)), text });
      }
    });

    const reply = () => new Promise<{ code: number; text: string }>((r) => (waiting = r));
    const command = async (line: string | null, expect: number[]) => {
      if (line !== null) socket.write(`${line}\r\n`);
      const r = await reply();
      if (!expect.includes(r.code)) throw new Error(`Email server said: ${r.text.split("\r\n").pop()}`);
      return r;
    };

    (async () => {
      await command(null, [220]);
      await command(`EHLO ${os.hostname().replace(/[^a-zA-Z0-9.-]/g, "") || "samehand"}`, [250]);
      if (config.user && config.pass) {
        await command("AUTH LOGIN", [334]);
        await command(b64(config.user), [334]);
        await command(b64(config.pass), [235]);
      }
      await command(`MAIL FROM:<${addressOf(config.from)}>`, [250]);
      await command(`RCPT TO:<${mail.to}>`, [250, 251]);
      await command("DATA", [354]);
      const body = buildMessage(config, mail).replace(/\r\n\./g, "\r\n.."); // dot-stuffing
      await command(`${body}\r\n.`, [250]);
      socket.write("QUIT\r\n");
      finish();
    })().catch((e) => finish(e instanceof Error ? e : new Error(String(e))));
  });
}
