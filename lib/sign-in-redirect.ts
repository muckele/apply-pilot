const FALLBACK = "/dashboard";
const MAX_LENGTH = 1000;
const ORIGIN = "https://apply-pilot.invalid";

// After sign-in, Apply Pilot returns to the page that sent the user to /login. Only a path on
// this site qualifies: an absolute URL, another host or "//host" goes to the dashboard, and so
// does /login itself, which would send a signed-in user round in a loop.
export function signInRedirectPath(callbackUrl: unknown): string {
  if (typeof callbackUrl !== "string" || callbackUrl.length > MAX_LENGTH) return FALLBACK;
  // A path starts with exactly one "/". Browsers read "/\host" and "/<tab>/host" as "//host",
  // so backslashes, whitespace and control characters are refused outright.
  if (!/^\/(?![/\\])/.test(callbackUrl) || /[\\\s\u0000-\u001f\u007f]/.test(callbackUrl)) return FALLBACK;
  const url = new URL(callbackUrl, ORIGIN);
  if (url.origin !== ORIGIN || /^\/login\/?$/.test(url.pathname)) return FALLBACK;
  return `${url.pathname}${url.search}${url.hash}`;
}
