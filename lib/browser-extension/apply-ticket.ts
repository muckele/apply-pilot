import { createHmac, timingSafeEqual } from "node:crypto";

// The Apply link on the user's own Apply page carries this ticket, so only a press there (not
// another site opening /apply-go/<runId>) arms the extension. It is stateless: an HMAC over the
// user, the run and the expiry, keyed by AUTH_SECRET.

export const APPLY_TICKET_TTL_MS = 12 * 60 * 60 * 1000;
const TICKET_PATTERN = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

function mac(secret: string, userId: string, runId: string, expiresAtSeconds: number): string {
  return createHmac("sha256", secret)
    .update(`apply-press:v1\0${userId}\0${runId}\0${expiresAtSeconds}`)
    .digest("base64url");
}

export function signApplyTicket(input: Readonly<{
  secret: string;
  userId: string;
  runId: string;
  expiresAt: Date;
}>): string {
  if (input.secret.length < 16) throw new Error("AUTH_SECRET is required to sign Apply links.");
  const expiresAtSeconds = Math.floor(input.expiresAt.getTime() / 1000);
  return `${expiresAtSeconds}.${mac(input.secret, input.userId, input.runId, expiresAtSeconds)}`;
}

export function verifyApplyTicket(input: Readonly<{
  secret: string;
  userId: string;
  runId: string;
  ticket: unknown;
  now: Date;
}>): boolean {
  if (input.secret.length < 16 || typeof input.ticket !== "string") return false;
  const match = TICKET_PATTERN.exec(input.ticket);
  if (!match) return false;
  const expiresAtSeconds = Number(match[1]);
  if (expiresAtSeconds * 1000 <= input.now.getTime()) return false;
  const expected = Buffer.from(mac(input.secret, input.userId, input.runId, expiresAtSeconds));
  const presented = Buffer.from(match[2]);
  return expected.length === presented.length && timingSafeEqual(expected, presented);
}

// The Apply button's link for one prepared run, or null when this server can't sign one.
export function applyGoHref(input: Readonly<{
  secret: string | undefined;
  userId: string;
  runId: string;
  now: Date;
}>): string | null {
  if (!input.secret || input.secret.length < 16) return null;
  const ticket = signApplyTicket({
    secret: input.secret,
    userId: input.userId,
    runId: input.runId,
    expiresAt: new Date(input.now.getTime() + APPLY_TICKET_TTL_MS)
  });
  return `/apply-go/${encodeURIComponent(input.runId)}?t=${encodeURIComponent(ticket)}`;
}
