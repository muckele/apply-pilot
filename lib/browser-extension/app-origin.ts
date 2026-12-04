// The Apply Pilot origins the extension talks to. Its own module so the small bundles (the note on
// the employer's page, the side panel) can check an origin without the API client.

const PRODUCTION_APP_ORIGIN = "https://apply-pilot-sepia.vercel.app";
export const DEFAULT_APP_ORIGIN = PRODUCTION_APP_ORIGIN;

// The Apply Pilot origins the manifest grants: production, or Apply Pilot running on this
// computer (any localhost port).
export function isAllowedAppOrigin(value: string): boolean {
  if (value === PRODUCTION_APP_ORIGIN) return true;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && url.hostname === "localhost" && url.origin === value;
  } catch {
    return false;
  }
}
