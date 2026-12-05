import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { protectedBrowserWorldBootstrapSource } from "@/lib/application-browser/protected-browser-world";
import { SUPPORTED_APPLICATION_HOSTS } from "@/lib/browser-extension/targets";
import { buildBrowserExtension } from "@/scripts/build-browser-extension";

type Manifest = Record<string, unknown> & {
  permissions: string[];
  host_permissions: string[];
};

async function manifest(): Promise<Manifest> {
  return JSON.parse(await readFile("browser-extension/manifest.json", "utf8")) as Manifest;
}

test("one extension named Apply Pilot, with exactly these permissions", async () => {
  const value = await manifest();
  assert.equal(value.manifest_version, 3);
  assert.equal(value.name, "Apply Pilot");
  assert.deepEqual([...value.permissions].sort(), ["activeTab", "scripting", "sidePanel", "storage"]);
  for (const forbidden of ["tabs", "webNavigation", "webRequest", "debugger", "cookies", "history", "<all_urls>", "nativeMessaging", "management"]) {
    assert.ok(!value.permissions.includes(forbidden), forbidden);
  }
  assert.equal(value.optional_host_permissions, undefined);
  assert.equal(value.optional_permissions, undefined);
});

test("host access is Apply Pilot plus the Greenhouse, Lever and Ashby application hosts only", async () => {
  const value = await manifest();
  assert.deepEqual(value.host_permissions, [
    "https://apply-pilot-sepia.vercel.app/*",
    "http://localhost/*",
    ...SUPPORTED_APPLICATION_HOSTS.map((host) => `https://${host}/*`)
  ]);
});

test("no channel to page scripts: no content scripts, no web-accessible resources, no external connections", async () => {
  const value = await manifest();
  assert.equal(value.content_scripts, undefined);
  assert.equal(value.web_accessible_resources, undefined);
  assert.deepEqual(value.externally_connectable, { ids: [], matches: [] });
  assert.deepEqual(value.background, { service_worker: "dist/service-worker.js" });
});

test("the extension runs the companion's own protected world, byte for byte", async () => {
  const built = await readFile("browser-extension/dist/protected-world.js", "utf8");
  assert.ok(built.endsWith(`\n${protectedBrowserWorldBootstrapSource()}\n`));
});

test("the committed dist/ is exactly what the build produces", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "apply-pilot-extension-build-"));
  try {
    await buildBrowserExtension(directory);
    const fresh = (await readdir(directory)).sort();
    const committed = (await readdir("browser-extension/dist")).sort();
    assert.deepEqual(committed, fresh);
    for (const file of fresh) {
      assert.equal(
        await readFile(path.join("browser-extension/dist", file), "utf8"),
        await readFile(path.join(directory, file), "utf8"),
        `browser-extension/dist/${file} is stale: run npm run build:extension`
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

const PROHIBITED_IN_EXTENSION_CODE: ReadonlyArray<[string, RegExp]> = [
  ["postMessage", /postMessage/],
  ["main-world injection", /world\s*:|["']MAIN["']/],
  ["click()", /\.click\s*\(/],
  ["submit()", /\.submit\s*\(/],
  ["requestSubmit", /requestSubmit/],
  ["dispatchEvent", /dispatchEvent/],
  ["focus()", /\.focus\s*\(/],
  ["window.open", /window\.open\s*\(/],
  ["navigation", /location\s*\.\s*(assign|replace|reload)\s*\(|location(\.href)?\s*=(?!=)/],
  ["history", /\bhistory\s*\.\s*(back|forward|go|pushState|replaceState)/],
  ["tab navigation", /chrome\.tabs\.(update|reload|goBack|goForward)/],
  ["external messaging", /onMessageExternal|onConnectExternal/],
  ["eval", /\beval\s*\(|new Function\s*\(/],
  ["injected functions", /executeScript\s*\(\s*\{[^}]*func\s*:/s]
];

for (const file of ["dist/service-worker.js", "dist/form-filler.js", "dist/side-panel.js", "dist/page-note.js"]) {
  test(`${file} never submits, navigates, clicks or talks to page scripts`, async () => {
    const source = await readFile(path.join("browser-extension", file), "utf8");
    for (const [name, pattern] of PROHIBITED_IN_EXTENSION_CODE) {
      assert.ok(!pattern.test(source), `${file} contains ${name}`);
    }
  });
}

test("the service worker injects only the reviewed files, into the top frame", async () => {
  const source = await readFile("browser-extension/dist/service-worker.js", "utf8");
  const calls = source.match(/executeScript\s*\(/g) ?? [];
  assert.equal(calls.length, 2);
  assert.match(source, /var FILES = \["dist\/protected-world\.js", "dist\/form-filler\.js"\];/);
  assert.match(source, /executeScript\(\{ target: \{ tabId, frameIds: \[0\] \}, files: FILES \}\)/);
  // The note on the form: its own small script, never the reader or the writer.
  assert.match(source, /var NOTE_FILES = \["dist\/page-note\.js"\];/);
  // After a Fill, only the very document that was filled gets its note; otherwise the top frame.
  assert.match(source, /const target = documentId \? \{ tabId, documentIds: \[documentId\] \} : \{ tabId, frameIds: \[0\] \};/);
  assert.match(source, /executeScript\(\{ target, files: NOTE_FILES \}\)/);
  assert.match(source, /await showNote\(tabId, state, filledDocumentId\)/);
});

test("the note script only adds its own element: it never reads or searches the employer's page", async () => {
  const source = await readFile("browser-extension/dist/page-note.js", "utf8");
  for (const [name, pattern] of [
    ["querySelector", /querySelector/],
    ["getElementById / getElementsBy", /getElementBy|getElementsBy/],
    ["a field's value", /\.value\b/],
    ["form elements", /\.elements\b|FormData/],
    ["HTML strings", /innerHTML|outerHTML|insertAdjacentHTML|DOMParser/],
    ["the protected world", /__applyPilotProtectedBrowserCapability/],
    ["the network", /fetch\s*\(|XMLHttpRequest|sendBeacon/],
    ["an open shadow root", /mode:\s*"open"/]
  ] as const) {
    assert.ok(!pattern.test(source), `dist/page-note.js contains ${name}`);
  }
  assert.match(source, /attachShadow\(\{ mode: "closed" \}\)/);
  // "Save it once" links open Apply Pilot in a new tab, with no opener and no referrer.
  assert.match(source, /setAttribute\("target", "_blank"\)/);
  assert.match(source, /setAttribute\("rel", "noopener noreferrer"\)/);
  assert.equal((source.match(/setAttribute\("href", /g) ?? []).length, 1, "one link site, checked by isSaveOnceHref");
});

test("the popup never sees the token and talks to no page", async () => {
  const source = await readFile("browser-extension/popup.js", "utf8");
  for (const pattern of [/browserToken/, /authorization/i, /postMessage/, /["']MAIN["']/, /fetch\s*\(/]) {
    assert.ok(!pattern.test(source), String(pattern));
  }
});

test("one Fill per Apply press: the in-flight guard is taken before any await", async () => {
  const source = await readFile("browser-extension/src/service-worker.ts", "utf8");
  const body = source.slice(source.indexOf("async function fill("));
  const guard = body.indexOf("fillsInFlight.add(tabId);");
  assert.ok(guard > 0);
  assert.ok(body.indexOf("await") > guard, "the guard comes before the first await");
  assert.match(body.slice(0, guard), /fillsInFlight\.has\(tabId\)\) return;/);
});

test("the content script waits on a location typeahead exactly as long as the world allows", async () => {
  const {
    PROTECTED_ATTACHMENT_MAX_MS,
    PROTECTED_ATTACHMENT_SETTLE_MAX_MS,
    PROTECTED_ATTACHMENT_SETTLE_QUIET_MS,
    PROTECTED_ATTACHMENT_SHOWN_WAIT_MS,
    PROTECTED_SELECT_CLOSE_WAIT_MS,
    PROTECTED_TYPEAHEAD_CONFIRM_WAIT_MS,
    PROTECTED_TYPEAHEAD_MAX_MS,
    PROTECTED_TYPEAHEAD_OPTION_WAIT_MS
  } = await import("@/lib/application-browser/protected-browser-world");
  // A react-select dropdown waits for its list, then for its pick, then closes the list it opened:
  // all of it inside the same limit.
  assert.ok(
    PROTECTED_TYPEAHEAD_OPTION_WAIT_MS + PROTECTED_TYPEAHEAD_CONFIRM_WAIT_MS + PROTECTED_SELECT_CLOSE_WAIT_MS < PROTECTED_TYPEAHEAD_MAX_MS
  );
  // A file write waits for the page to settle, then for its upload widget's chip, inside its own
  // limit (2026-12-04), which the content script uses for file writes only.
  assert.ok(PROTECTED_ATTACHMENT_SHOWN_WAIT_MS < PROTECTED_TYPEAHEAD_MAX_MS);
  assert.ok(PROTECTED_ATTACHMENT_SETTLE_MAX_MS + PROTECTED_ATTACHMENT_SHOWN_WAIT_MS < PROTECTED_ATTACHMENT_MAX_MS);
  assert.ok(PROTECTED_ATTACHMENT_SETTLE_QUIET_MS < PROTECTED_ATTACHMENT_SETTLE_MAX_MS);
  const source = await readFile("browser-extension/src/form-filler.ts", "utf8");
  assert.match(source, new RegExp(`const TYPEAHEAD_MAX_MS = ${PROTECTED_TYPEAHEAD_MAX_MS.toLocaleString("en-US").replace(",", "_")};`));
  assert.match(source, new RegExp(`const ATTACHMENT_MAX_MS = ${PROTECTED_ATTACHMENT_MAX_MS.toLocaleString("en-US").replace(",", "_")};`));
  assert.match(source, /Date\.now\(\) \+ \(isFile \? ATTACHMENT_MAX_MS : TYPEAHEAD_MAX_MS\)/);
  // A PENDING answer is asked again only after waiting on the page; past the limit it is a failure.
  assert.match(source, /await world\.waitForChange\(\{ \.\.\.world\.snapshot\(\), timeoutMs: TYPEAHEAD_POLL_MS \}\);/);
  assert.match(source, /result = \{ status: "FAILED", reason: "WRITE_FAILED" \};/);
});
