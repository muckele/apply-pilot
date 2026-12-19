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

// Apply Pilot on this computer is for developing it. Only an unpacked copy's manifest grants
// localhost: the packaging step drops it from the Chrome Web Store copy.
type ManifestHosts = Readonly<{ host_permissions?: readonly string[] }>;

export function isDevelopmentCopy(manifest: ManifestHosts): boolean {
  return manifest.host_permissions?.includes("http://localhost/*") ?? false;
}

// The addresses this copy of the extension can be pointed at.
export function isSelectableAppOrigin(value: string, manifest: ManifestHosts): boolean {
  return isAllowedAppOrigin(value) && (value === PRODUCTION_APP_ORIGIN || isDevelopmentCopy(manifest));
}
