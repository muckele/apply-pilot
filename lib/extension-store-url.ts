/** The extension's Chrome Web Store page, or null until it has one. Any other address is ignored. */
export function extensionStoreUrl(value = process.env.NEXT_PUBLIC_EXTENSION_STORE_URL): string | null {
  return value?.startsWith("https://chromewebstore.google.com/") ? value : null;
}
