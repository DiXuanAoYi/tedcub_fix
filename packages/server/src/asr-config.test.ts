import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AsrConfigStore } from "./asr-config.js";

function makeTempFile(): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-asr-config-"));
  return { dir, file: path.join(dir, "tedcub-asr-config.json") };
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Windows may keep a handle briefly; best-effort cleanup.
  }
}

test("ASR config defaults to zero-setup browser mode and never exposes stored secrets", () => {
  const { dir, file } = makeTempFile();
  try {
    const store = new AsrConfigStore(file);
    const defaults = store.getPublic();
    assert.equal(defaults.activeProvider, "browser");
    assert.equal(defaults.autoStopSilenceSec, 5);
    assert.equal(defaults.autoSendOnFinish, false);
    assert.equal(defaults.providers.tencent.configured, false);
    assert.equal(defaults.providers.xfyun.configured, false);
    assert.equal(defaults.providers.doubao.configured, false);
    assert.equal(defaults.signupInfo.length, 4);
    assert.equal(fs.existsSync(file), false, "reading defaults must not create a secrets file");

    const saved = store.save({
      activeProvider: "tencent",
      autoStopSilenceSec: 7,
      autoSendOnFinish: true,
      tencent: {
        appId: "1300000000",
        secretId: "AKID-public-id",
        secretKey: "tencent-very-secret",
        engineModelType: "16k_zh",
      },
      xfyun: { appId: "xf-app", apiKey: "xf-very-secret" },
      doubao: { appId: "db-app", accessToken: "db-very-secret", resourceId: "volc.custom" },
    });
    assert.equal(saved.activeProvider, "tencent");
    assert.equal(saved.autoStopSilenceSec, 7);
    assert.equal(saved.autoSendOnFinish, true);
    assert.equal(saved.providers.tencent.configured, true);
    assert.equal(saved.providers.tencent.hasSecretKey, true);
    assert.equal(saved.providers.xfyun.configured, true);
    assert.equal(saved.providers.xfyun.hasApiKey, true);
    assert.equal(saved.providers.doubao.configured, true);
    assert.equal(saved.providers.doubao.hasAccessToken, true);
    assert.equal(saved.providers.doubao.resourceId, "volc.custom");
    const publicJson = JSON.stringify(saved);
    for (const secret of ["tencent-very-secret", "xf-very-secret", "db-very-secret"]) {
      assert.equal(publicJson.includes(secret), false, "public config must only expose has/has-not flags");
    }

    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(raw.tencent.secretKey, "tencent-very-secret");
    assert.equal(raw.xfyun.apiKey, "xf-very-secret");
    assert.equal(raw.doubao.accessToken, "db-very-secret");
    assert.equal(typeof raw.updatedAt, "string");
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
  } finally {
    removeDir(dir);
  }
});

test("ASR settings preserve omitted/masked secrets, honor clears, and clamp invalid values", () => {
  const { dir, file } = makeTempFile();
  try {
    const store = new AsrConfigStore(file);
    store.save({
      activeProvider: "xfyun",
      autoStopSilenceSec: 6,
      tencent: { appId: "tencent-app", secretId: "sid", secretKey: "keep-tencent" },
      xfyun: { appId: "xf-app", apiKey: "keep-xfyun" },
      doubao: { appId: "db-app", accessToken: "keep-doubao" },
    });

    // A UI save that leaves masked/blank secret inputs untouched keeps the existing values.
    store.save({
      activeProvider: "doubao",
      autoStopSilenceSec: 999,
      tencent: { appId: "tencent-app", secretId: "sid", secretKey: "••••••••" },
      xfyun: { appId: "xf-app", apiKey: "" },
      doubao: { appId: "db-app", accessToken: "*" },
    });
    let cfg = store.load();
    assert.equal(cfg.activeProvider, "doubao");
    assert.equal(cfg.autoStopSilenceSec, 6, "out-of-range setting falls back to the previous valid value");
    assert.equal(cfg.tencent.secretKey, "keep-tencent");
    assert.equal(cfg.xfyun.apiKey, "keep-xfyun");
    assert.equal(cfg.doubao.accessToken, "keep-doubao");

    // A fresh unmasked value rotates the secret; explicit clear flags remove it.
    store.save({
      autoStopSilenceSec: 12.6,
      tencent: { secretKey: "rotated-tencent" },
      xfyun: { clearApiKey: true },
      doubao: { clearAccessToken: true },
    });
    cfg = store.load();
    assert.equal(cfg.autoStopSilenceSec, 13);
    assert.equal(cfg.tencent.secretKey, "rotated-tencent");
    assert.equal(cfg.xfyun.apiKey, "");
    assert.equal(cfg.doubao.accessToken, "");
    const pub = store.getPublic();
    assert.equal(pub.providers.tencent.configured, true);
    assert.equal(pub.providers.xfyun.configured, false);
    assert.equal(pub.providers.doubao.configured, false);
    assert.equal(pub.activeProvider, "doubao", "unspecified active provider stays unchanged");
  } finally {
    removeDir(dir);
  }
});

test("corrupt ASR config falls back to safe defaults instead of throwing", () => {
  const { dir, file } = makeTempFile();
  try {
    fs.writeFileSync(file, "{ not valid json", "utf8");
    const store = new AsrConfigStore(file);
    const pub = store.getPublic();
    assert.equal(pub.activeProvider, "browser");
    assert.equal(pub.providers.tencent.configured, false);
    assert.equal(pub.autoStopSilenceSec, 5);
  } finally {
    removeDir(dir);
  }
});
