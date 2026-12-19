import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import JSZip from "jszip";

import { EXTENSION_DIR } from "@/scripts/build-browser-extension";

// Packs the committed extension twice, into output/ (never committed):
// - store: for the Chrome Web Store, which gives the item its own ID, so without "key";
// - tester: for "Load unpacked" until the store approves it, with "key" so it keeps the ID that
//   Apply Pilot already accepts.
// Neither asks for localhost, which only the repository's own copy needs.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOP_LEVEL_FILES = ["popup.css", "popup.html", "popup.js", "side-panel.css", "side-panel.html"];
const TESTER_FOLDER = "apply-pilot-extension/";
// One fixed time, so the same files always make the same zip.
const DATE = new Date("2026-01-01T00:00:00Z");

type Manifest = { version: string; key?: string; host_permissions: string[] } & Record<string, unknown>;

export async function packageBrowserExtension(outDir = path.join(ROOT, "output")): Promise<{ store: string; tester: string }> {
  const manifest = JSON.parse(await readFile(path.join(EXTENSION_DIR, "manifest.json"), "utf8")) as Manifest;
  const tester: Manifest = {
    ...manifest,
    host_permissions: manifest.host_permissions.filter((pattern) => !pattern.startsWith("http://localhost/"))
  };
  const store: Manifest = { ...tester };
  delete store.key;

  const files = [...TOP_LEVEL_FILES];
  for (const folder of ["dist", "icons"]) {
    for (const name of await readdir(path.join(EXTENSION_DIR, folder))) files.push(`${folder}/${name}`);
  }
  const write = async (name: string, contents: Manifest, prefix: string, extra: string[]) => {
    const zip = new JSZip();
    const add = (file: string, data: string | Buffer) => zip.file(`${prefix}${file}`, data, { date: DATE, createFolders: false });
    add("manifest.json", `${JSON.stringify(contents, null, 2)}\n`);
    for (const file of [...files, ...extra].sort()) add(file, await readFile(path.join(EXTENSION_DIR, file)));
    const target = path.join(outDir, `apply-pilot-extension-${manifest.version}-${name}.zip`);
    await writeFile(target, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
    return target;
  };
  await mkdir(outDir, { recursive: true });
  return {
    store: await write("store", store, "", []),
    tester: await write("tester", tester, TESTER_FOLDER, ["INSTALL.txt"])
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  packageBrowserExtension(process.argv[2] ? path.resolve(process.argv[2]) : undefined)
    .then(({ store, tester }) => {
      for (const file of [store, tester]) console.log(path.relative(process.cwd(), file));
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
