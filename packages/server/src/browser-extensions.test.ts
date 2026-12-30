import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import zlib from "node:zlib";
import { Hono } from "hono";
import {
  BrowserExtensionError,
  BrowserExtensionsManager,
  applyWebView2ManifestCompat,
  compareExtensionVersions,
  extractZipSafe,
  inspectExtensionManifestDetails,
  normalizeGitHubInput,
  parseChromeStoreInput,
  parseEdgeStoreInput,
  sanitizeZipEntryPath,
  stripCrxHeader,
  validateAndFlattenExtensionDir,
} from "./browser-extensions.js";
import { registerBrowserExtensionsRoutes } from "./routes/browser-extensions-routes.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "tedcub-ext-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

/**
 * Minimal pure-Node ZIP builder (supports STORED method 0 and DEFLATE method 8).
 */
function buildTestZip(
  files: Array<{ name: string; content: Buffer | string; deflate?: boolean }>,
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const rawBuf = typeof file.content === "string" ? Buffer.from(file.content, "utf8") : file.content;
    const useDeflate = Boolean(file.deflate);
    const compBuf = useDeflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = useDeflate ? 8 : 0;

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(0, 14); // crc32 (not checked by inflateRawSync)
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, compBuf);

    // Central Directory Header (46 bytes + name)
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);

    cdParts.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function wrapCrx2(zipBuf: Buffer): Buffer {
  const pubKey = Buffer.from("fake-public-key-bytes");
  const sig = Buffer.from("fake-signature-bytes");
  const header = Buffer.alloc(16);
  header.write("Cr24", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(pubKey.length, 8);
  header.writeUInt32LE(sig.length, 12);
  return Buffer.concat([header, pubKey, sig, zipBuf]);
}

function wrapCrx3(zipBuf: Buffer): Buffer {
  const protoHeader = Buffer.from("crx3-protobuf-header-payload-12345");
  const header = Buffer.alloc(12);
  header.write("Cr24", 0, "ascii");
  header.writeUInt32LE(3, 4);
  header.writeUInt32LE(protoHeader.length, 8);
  return Buffer.concat([header, protoHeader, zipBuf]);
}

test("stripCrxHeader handles raw ZIP, CRX2, and CRX3 and rejects malformed headers", () => {
  const zip = buildTestZip([{ name: "manifest.json", content: "{}" }]);

  assert.equal(stripCrxHeader(zip).equals(zip), true);
  assert.equal(stripCrxHeader(wrapCrx2(zip)).equals(zip), true);
  assert.equal(stripCrxHeader(wrapCrx3(zip)).equals(zip), true);

  assert.throws(() => stripCrxHeader(Buffer.from("NOT_CRX_OR_ZIP")), BrowserExtensionError);

  const badVersion = Buffer.alloc(16);
  badVersion.write("Cr24", 0, "ascii");
  badVersion.writeUInt32LE(99, 4);
  assert.throws(() => stripCrxHeader(badVersion), /不支持的 CRX 版本/);

  const truncatedCrx3 = Buffer.alloc(12);
  truncatedCrx3.write("Cr24", 0, "ascii");
  truncatedCrx3.writeUInt32LE(3, 4);
  truncatedCrx3.writeUInt32LE(500, 8);
  assert.throws(() => stripCrxHeader(truncatedCrx3), /越界/);
});

test("sanitizeZipEntryPath and extractZipSafe extract valid entries and block Zip Slip payloads", () => {
  assert.equal(sanitizeZipEntryPath("popup/index.html"), "popup/index.html");
  assert.equal(sanitizeZipEntryPath("./manifest.json"), "manifest.json");
  assert.throws(() => sanitizeZipEntryPath("../evil.js"), /Zip Slip/);
  assert.throws(() => sanitizeZipEntryPath("a/../../evil.js"), /Zip Slip/);
  assert.throws(() => sanitizeZipEntryPath("/etc/passwd"), /绝对路径/);
  assert.throws(() => sanitizeZipEntryPath("C:\\Windows\\evil.dll"), /绝对路径/);
  assert.throws(() => sanitizeZipEntryPath("manifest.json\0.txt"), /空字节/);

  const dest = makeTempDir("tedcub-zip-extract-");
  const validZip = buildTestZip([
    { name: "manifest.json", content: '{"manifest_version":3,"name":"Test","version":"1.0"}', deflate: false },
    { name: "scripts/bg.js", content: "console.log('hello extension');", deflate: true },
  ]);
  extractZipSafe(validZip, dest);
  assert.equal(fs.existsSync(path.join(dest, "manifest.json")), true);
  assert.equal(
    fs.readFileSync(path.join(dest, "scripts", "bg.js"), "utf8"),
    "console.log('hello extension');",
  );

  const evilDest = makeTempDir("tedcub-zip-slip-");
  const evilZip = buildTestZip([
    { name: "manifest.json", content: "{}" },
    { name: "../../outside.txt", content: "pwned" },
  ]);
  assert.throws(() => extractZipSafe(evilZip, evilDest), /Zip Slip/);
  assert.equal(fs.existsSync(path.resolve(evilDest, "../../outside.txt")), false);
});

test("parseChromeStoreInput and parseEdgeStoreInput support 32-char IDs and store URLs", () => {
  const validId = "ddkjiahejlhfcafbddmgiahcphecmpfh";

  const chromeFromId = parseChromeStoreInput(validId.toUpperCase());
  assert.ok(chromeFromId);
  assert.equal(chromeFromId.storeId, validId);
  assert.ok(chromeFromId.crxUrl.includes(`id%3D${validId}%26uc`));

  const chromeFromNewUrl = parseChromeStoreInput(
    `https://chromewebstore.google.com/detail/ublock-origin-lite/${validId}?hl=zh-CN`,
  );
  assert.ok(chromeFromNewUrl);
  assert.equal(chromeFromNewUrl.storeId, validId);

  const chromeFromLegacyUrl = parseChromeStoreInput(
    `https://chrome.google.com/webstore/detail/react-developer-tools/${validId}`,
  );
  assert.ok(chromeFromLegacyUrl);
  assert.equal(chromeFromLegacyUrl.storeId, validId);

  assert.equal(parseChromeStoreInput("https://example.com/detail/not-chrome"), null);
  assert.equal(parseChromeStoreInput("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"), null);

  const edgeId = "odfafepnkmbhccpbejgmiehpchacaeak";
  const edgeFromUrl = parseEdgeStoreInput(
    `https://microsoftedge.microsoft.com/addons/detail/ublock-origin/${edgeId}`,
  );
  assert.ok(edgeFromUrl);
  assert.equal(edgeFromUrl.storeId, edgeId);
  assert.ok(edgeFromUrl.crxUrl.includes("edge.microsoft.com/extensionwebstorebase/v1/crx"));
  assert.equal(parseEdgeStoreInput("https://chromewebstore.google.com/detail/x/" + edgeId), null);
});

test("normalizeGitHubInput normalizes repo URLs, shorthands, and direct archive links", () => {
  const fromUrl = normalizeGitHubInput("https://github.com/gorhill/uBlock.git");
  assert.deepEqual(fromUrl, {
    kind: "repo",
    owner: "gorhill",
    repo: "uBlock",
    apiUrl: "https://api.github.com/repos/gorhill/uBlock/releases/latest",
    homepageUrl: "https://github.com/gorhill/uBlock",
  });

  const fromReleases = normalizeGitHubInput("https://github.com/refined-github/refined-github/releases/latest");
  assert.equal(fromReleases?.kind, "repo");
  if (fromReleases?.kind === "repo") {
    assert.equal(fromReleases.owner, "refined-github");
    assert.equal(fromReleases.repo, "refined-github");
  }

  const fromShorthand = normalizeGitHubInput("darkreader/darkreader");
  assert.equal(fromShorthand?.kind, "repo");

  const direct = normalizeGitHubInput(
    "https://github.com/gorhill/uBlock/releases/download/1.0/uBOLite.chromium.zip",
  );
  assert.equal(direct?.kind, "direct_url");
});

test("validateAndFlattenExtensionDir flattens single wrapper subdir, resolves _locales, and validates manifest.json", () => {
  const dir = makeTempDir("tedcub-ext-flatten-");
  const nested = path.join(dir, "my-ext-1.0.0");
  fs.mkdirSync(path.join(nested, "_locales", "en"), { recursive: true });
  fs.mkdirSync(path.join(dir, "__MACOSX"), { recursive: true });
  fs.writeFileSync(
    path.join(nested, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "__MSG_extName__",
      version: "1.2.3",
      description: "__MSG_extDesc__",
      default_locale: "en",
    }),
  );
  fs.writeFileSync(
    path.join(nested, "_locales", "en", "messages.json"),
    JSON.stringify({
      extName: { message: "Sample Extension" },
      extDesc: { message: "Localized description" },
    }),
  );
  fs.writeFileSync(path.join(nested, "background.js"), "console.log(1);");

  const meta = validateAndFlattenExtensionDir(dir, { flattenSingleSubdir: true });
  assert.equal(meta.flattened, true);
  assert.equal(meta.name, "Sample Extension");
  assert.equal(meta.version, "1.2.3");
  assert.equal(meta.description, "Localized description");
  assert.equal(fs.existsSync(path.join(dir, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(dir, "background.js")), true);
  assert.equal(fs.existsSync(nested), false);

  const badDir = makeTempDir("tedcub-ext-bad-");
  fs.writeFileSync(
    path.join(badDir, "manifest.json"),
    JSON.stringify({ manifest_version: 1, name: "Old", version: "0.1" }),
  );
  assert.throws(() => validateAndFlattenExtensionDir(badDir), /manifest_version/);
});

test("BrowserExtensionsManager and routes handle local CRX3 upload, unpacked folder, mocked remote stores, and safe delete", async () => {
  const dataDir = makeTempDir("tedcub-ext-data-");
  const chromeId = "ddkjiahejlhfcafbddmgiahcphecmpfh";

  const mockZip = buildTestZip([
    {
      name: "pkg/manifest.json",
      content: JSON.stringify({
        manifest_version: 3,
        name: "Mock Store Ext",
        version: "2.0.1",
        description: "Installed via mock CRX3",
      }),
      deflate: true,
    },
    { name: "pkg/content.js", content: "console.log('content');", deflate: true },
  ]);
  const mockCrx3 = wrapCrx3(mockZip);

  const manager = new BrowserExtensionsManager(dataDir, {
    fetchFn: async (rawUrl) => {
      if (rawUrl.includes("api.github.com/repos/owner/repo/releases/latest")) {
        const body = JSON.stringify({
          assets: [
            {
              name: "owner-repo-1.0.0.zip",
              browser_download_url: "https://github.com/owner/repo/releases/download/v1.0.0/owner-repo-1.0.0.zip",
            },
          ],
        });
        return { response: new Response(body, { status: 200 }), finalUrl: rawUrl };
      }
      if (rawUrl.includes("clients2.google.com") || rawUrl.includes("owner-repo-1.0.0.zip")) {
        return { response: new Response(new Uint8Array(mockCrx3), { status: 200 }), finalUrl: rawUrl };
      }
      return { response: new Response("not found", { status: 404 }), finalUrl: rawUrl };
    },
  });

  const app = new Hono();
  let allowDesktop = true;
  registerBrowserExtensionsRoutes(app, {
    browserExtensionsManager: manager,
    isLocalDesktopRequest: () => allowDesktop,
  });

  // 1) Search offline / direct ID
  const searchRes = await app.request(
    `http://127.0.0.1/api/browser/extensions/search?platform=chrome&q=${chromeId}`,
  );
  assert.equal(searchRes.status, 200);
  const searchJson = (await searchRes.json()) as { ok: boolean; results: Array<{ id: string }> };
  assert.equal(searchJson.ok, true);
  assert.equal(searchJson.results[0]?.id, chromeId);

  // 2) Install Chrome CRX3 via mocked fetch
  const chromeRes = await app.request("http://127.0.0.1/api/browser/extensions/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      platform: "chrome",
      queryOrUrl: `https://chromewebstore.google.com/detail/ublock-origin-lite/${chromeId}`,
    }),
  });
  assert.equal(chromeRes.status, 200);
  const chromeJson = (await chromeRes.json()) as {
    ok: boolean;
    extension: { id: string; unpackedPath: string; name: string; version: string };
  };
  assert.equal(chromeJson.ok, true);
  assert.equal(chromeJson.extension.name, "Mock Store Ext");
  assert.equal(fs.existsSync(path.join(chromeJson.extension.unpackedPath, "manifest.json")), true);

  // 3) Install GitHub repo via mocked release API + asset download
  const ghRes = await app.request("http://127.0.0.1/api/browser/extensions/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "github", queryOrUrl: "https://github.com/owner/repo" }),
  });
  assert.equal(ghRes.status, 200);

  // 4) Install local base64 CRX3 archive
  const localZipRes = await app.request("http://127.0.0.1/api/browser/extensions/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      platform: "local",
      fileName: "my-local.crx",
      archiveBase64: mockCrx3.toString("base64"),
    }),
  });
  assert.equal(localZipRes.status, 200);
  const localZipJson = (await localZipRes.json()) as {
    ok: boolean;
    extension: { id: string; unpackedPath: string };
  };
  assert.equal(fs.existsSync(path.join(localZipJson.extension.unpackedPath, "content.js")), true);

  // 5) Install external unpacked folder and verify DELETE does NOT delete external user folder
  const externalDir = makeTempDir("tedcub-ext-user-folder-");
  fs.writeFileSync(
    path.join(externalDir, "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: "External Folder Ext", version: "0.9.0" }),
  );
  const extRes = await app.request("http://127.0.0.1/api/browser/extensions/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "local", unpackedDirPath: externalDir }),
  });
  assert.equal(extRes.status, 200);
  const extJson = (await extRes.json()) as { ok: boolean; extension: { id: string } };

  // List installed
  const listRes = await app.request("http://127.0.0.1/api/browser/extensions/installed");
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { ok: boolean; extensions: Array<{ id: string }> };
  assert.equal(listJson.extensions.length, 4);

  // Delete managed extension -> deletes managed directory
  const delManagedRes = await app.request(
    `http://127.0.0.1/api/browser/extensions/${encodeURIComponent(localZipJson.extension.id)}`,
    { method: "DELETE" },
  );
  assert.equal(delManagedRes.status, 200);
  assert.equal(fs.existsSync(localZipJson.extension.unpackedPath), false);

  // Delete external folder extension -> removes record only, preserves external user folder
  const delExtRes = await app.request(
    `http://127.0.0.1/api/browser/extensions/${encodeURIComponent(extJson.extension.id)}`,
    { method: "DELETE" },
  );
  assert.equal(delExtRes.status, 200);
  assert.equal(fs.existsSync(externalDir), true);

  // Non-desktop request rejected with 403
  allowDesktop = false;
  const forbiddenRes = await app.request("http://127.0.0.1/api/browser/extensions/installed");
  assert.equal(forbiddenRes.status, 403);
});

test("inspectExtensionManifestDetails, compareExtensionVersions, reloadLocal, checkUpdates, scanLocalBrowsers & importFromLocalBrowser", async () => {
  assert.equal(compareExtensionVersions("2.1.0", "2.0.9"), 1);
  assert.equal(compareExtensionVersions("v1.10.2", "1.2.9"), 1);
  assert.equal(compareExtensionVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareExtensionVersions("1.0.0", "1.0.1"), -1);

  const dataDir = makeTempDir("tedcub-ext-v2-data-");
  const mockLocalUserData = makeTempDir("tedcub-mock-chrome-");
  const sampleId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const extVersionDir = path.join(mockLocalUserData, "Default", "Extensions", sampleId, "1.2.3_0");
  fs.mkdirSync(extVersionDir, { recursive: true });
  fs.writeFileSync(
    path.join(extVersionDir, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Sample Migrated Ext",
      version: "1.2.3",
      description: "Test migration",
      permissions: ["storage", "tabs", "<all_urls>"],
      host_permissions: ["https://*/*"],
      options_ui: { page: "options.html" },
      action: { default_popup: "popup.html" },
    }),
  );
  fs.writeFileSync(path.join(extVersionDir, "options.html"), "<html></html>");

  const details = inspectExtensionManifestDetails(extVersionDir, { includeSize: true });
  assert.equal(details.manifestVersion, 3);
  assert.deepEqual(details.permissions, ["storage", "tabs"]);
  assert.deepEqual(details.hostPermissions, ["https://*/*", "<all_urls>"]);
  assert.equal(details.optionsPage, "options.html");
  assert.equal(details.popupPage, "popup.html");
  assert.ok((details.sizeBytes ?? 0) > 0);

  const manager = new BrowserExtensionsManager(dataDir, {
    fetchFn: async (rawUrl) => {
      if (rawUrl.includes("getproductdetailsbycrxid")) {
        return {
          response: new Response(JSON.stringify({ version: "2.0.0" }), { status: 200 }),
          finalUrl: rawUrl,
        };
      }
      return { response: new Response("not found", { status: 404 }), finalUrl: rawUrl };
    },
  });

  // Scan local browser
  const scanned = manager.scanLocalBrowsers([
    { browser: "edge", userDataDir: mockLocalUserData },
  ]);
  assert.equal(scanned.length, 1);
  assert.equal(scanned[0].storeId, sampleId);
  assert.equal(scanned[0].alreadyInstalled, false);

  // Import from local browser (copies into managed dir, never deletes source)
  const imported = manager.importFromLocalBrowser({
    storeId: sampleId,
    unpackedPath: extVersionDir,
    browser: "edge",
  });
  assert.equal(imported.id, `edge-${sampleId}`);
  assert.equal(imported.version, "1.2.3");
  assert.equal(imported.optionsPage, "options.html");
  assert.equal(imported.popupPage, "popup.html");
  assert.equal(fs.existsSync(extVersionDir), true);

  // Re-scan marks alreadyInstalled = true
  const scannedAfter = manager.scanLocalBrowsers([
    { browser: "edge", userDataDir: mockLocalUserData },
  ]);
  assert.equal(scannedAfter[0].alreadyInstalled, true);

  // Check updates detects 2.0.0 > 1.2.3
  const updates = await manager.checkUpdates();
  const upd = updates.find((u) => u.id === imported.id);
  assert.ok(upd);
  assert.equal(upd.hasUpdate, true);
  assert.equal(upd.latestVersion, "2.0.0");

  // Reload local picks up bumped manifest version
  const manifestInManaged = path.join(imported.unpackedPath, "manifest.json");
  const curManifest = JSON.parse(fs.readFileSync(manifestInManaged, "utf8")) as Record<string, unknown>;
  curManifest.version = "1.2.4";
  fs.writeFileSync(manifestInManaged, JSON.stringify(curManifest));
  const reloaded = manager.reloadLocal(imported.id);
  assert.equal(reloaded.version, "1.2.4");
});

test("applyWebView2ManifestCompat promotes optional permissions, wraps MV3 service_worker, and is idempotent", () => {
  const extDir = makeTempDir("tedcub-wv2-compat-");
  const origManifest = {
    manifest_version: 3,
    name: "ClearClip-like Extension",
    version: "1.33.4",
    background: {
      service_worker: "background.js",
    },
    permissions: ["activeTab", "scripting", "tabs", "storage"],
    optional_permissions: ["cookies", "downloads.ui"],
    host_permissions: ["http://127.0.0.1/*", "http://localhost/*"],
    optional_host_permissions: ["<all_urls>"],
  };
  fs.writeFileSync(path.join(extDir, "manifest.json"), JSON.stringify(origManifest, null, 2), "utf8");

  const first = applyWebView2ManifestCompat(extDir);
  assert.equal(first.modified, true);
  assert.equal(first.installedSwBridge, true);
  assert.deepEqual(first.promotedPermissions, ["cookies"]);
  assert.deepEqual(first.promotedHostPermissions, ["<all_urls>"]);
  assert.equal(fs.existsSync(path.join(extDir, "manifest.tedcub-orig.json")), true);
  assert.equal(fs.existsSync(path.join(extDir, "tedcub-sw-entry.js")), true);
  assert.equal(fs.existsSync(path.join(extDir, "tedcub-sw-compat.js")), true);
  assert.equal(fs.existsSync(path.join(extDir, "tedcub-sw-bridge-cfg.js")), true);
  assert.ok(fs.readFileSync(path.join(extDir, "tedcub-sw-entry.js"), "utf8").includes("importScripts('background.js')"));

  const patched = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8")) as Record<string, unknown>;
  assert.ok(Array.isArray(patched.permissions) && patched.permissions.includes("cookies"));
  assert.deepEqual(patched.optional_permissions, ["downloads.ui"]);
  assert.ok(Array.isArray(patched.host_permissions) && patched.host_permissions.includes("<all_urls>"));
  assert.equal(patched.optional_host_permissions, undefined);
  assert.equal((patched.background as Record<string, unknown>).service_worker, "tedcub-sw-entry.js");

  // Second run is a no-op (idempotent)
  const second = applyWebView2ManifestCompat(extDir);
  assert.equal(second.modified, false);
  assert.equal(second.installedSwBridge, false);
  assert.deepEqual(second.promotedPermissions, []);
  assert.deepEqual(second.promotedHostPermissions, []);
});
