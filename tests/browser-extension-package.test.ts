import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import JSZip from "jszip";
import sharp from "sharp";

import { SUPPORTED_APPLICATION_HOSTS } from "@/lib/browser-extension/targets";
import { UNPACKED_EXTENSION_ID } from "@/lib/browser-extension/session-token";
import { packageBrowserExtension } from "@/scripts/package-browser-extension";

const HOSTS = ["https://apply-pilot-sepia.vercel.app/*", ...SUPPORTED_APPLICATION_HOSTS.map((host) => `https://${host}/*`)];
const FILES = [
  "dist/form-filler.js", "dist/page-note.js", "dist/protected-world.js", "dist/service-worker.js", "dist/side-panel.js",
  "icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png", "manifest.json",
  "popup.css", "popup.html", "popup.js", "side-panel.css", "side-panel.html"
];

async function packaged() {
  const directory = await mkdtemp(path.join(tmpdir(), "apply-pilot-extension-package-"));
  try {
    const { store, tester } = await packageBrowserExtension(directory);
    return {
      store: { name: path.basename(store), zip: await JSZip.loadAsync(await readFile(store)) },
      tester: { name: path.basename(tester), zip: await JSZip.loadAsync(await readFile(tester)) }
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const manifestIn = async (zip: JSZip, prefix = "") =>
  JSON.parse(await zip.file(`${prefix}manifest.json`)!.async("string")) as Record<string, unknown>;
const filesIn = (zip: JSZip) => Object.values(zip.files).filter((file) => !file.dir).map((file) => file.name).sort();

test("the store package holds only the extension's own files, with no fixed key and no localhost access", async () => {
  const { store } = await packaged();
  const source = JSON.parse(await readFile("browser-extension/manifest.json", "utf8")) as Record<string, unknown>;
  const manifest = await manifestIn(store.zip);
  assert.deepEqual(filesIn(store.zip), FILES);
  assert.equal(store.name, `apply-pilot-extension-${source.version}-store.zip`);
  assert.deepEqual(manifest.host_permissions, HOSTS);
  assert.equal("key" in manifest, false);
  // Everything else is the folder's own manifest, word for word.
  const expected = { ...source, host_permissions: HOSTS };
  delete (expected as { key?: unknown }).key;
  assert.deepEqual(manifest, expected);
});

test("the tester package unzips to one folder and keeps the ID Apply Pilot already accepts", async () => {
  const { tester } = await packaged();
  const folder = "apply-pilot-extension/";
  assert.deepEqual(filesIn(tester.zip), [...FILES, "INSTALL.txt"].map((file) => `${folder}${file}`).sort());
  const manifest = await manifestIn(tester.zip, folder);
  assert.deepEqual(manifest.host_permissions, HOSTS);
  // Chrome derives an unpacked extension's ID from its key: the first 32 hex digits of the
  // key's SHA-256, written with the letters a to p.
  const digest = createHash("sha256").update(Buffer.from(String(manifest.key), "base64")).digest("hex").slice(0, 32);
  assert.equal([...digest].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join(""), UNPACKED_EXTENSION_ID);
  const install = await tester.zip.file(`${folder}INSTALL.txt`)!.async("string");
  assert.match(install, /chrome:\/\/extensions/);
  assert.match(install, /Load unpacked/);
});

test("the packaged scripts are the reviewed, committed ones", async () => {
  const { store, tester } = await packaged();
  for (const file of FILES.filter((name) => name.endsWith(".js"))) {
    const committed = await readFile(path.join("browser-extension", file), "utf8");
    assert.equal(await store.zip.file(file)!.async("string"), committed, file);
    assert.equal(await tester.zip.file(`apply-pilot-extension/${file}`)!.async("string"), committed, file);
  }
});

test("every icon the manifest names is a square PNG of that size", async () => {
  const manifest = JSON.parse(await readFile("browser-extension/manifest.json", "utf8")) as {
    icons: Record<string, string>; action: { default_icon: Record<string, string> };
  };
  assert.deepEqual(Object.keys(manifest.icons), ["16", "32", "48", "128"]);
  for (const [size, file] of [...Object.entries(manifest.icons), ...Object.entries(manifest.action.default_icon)]) {
    const image = await sharp(path.join("browser-extension", file)).metadata();
    assert.deepEqual([image.format, image.width, image.height, image.hasAlpha], ["png", Number(size), Number(size), true]);
  }
});
