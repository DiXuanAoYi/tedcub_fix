import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { iterateSmartGithubMirrors } from "@chat-sop/harness-pi";
import { readResponseBytesCapped, safeFetchPublicUrl } from "./ssrf-guard.js";
import type { StandaloneProviderManager } from "./standalone-providers.js";

export const AGENT2API_REPO = "aimod-cc/Agent2API";
export const AGENT2API_DEFAULT_URL = "http://127.0.0.1:3065";
export const AGENT2API_STANDALONE_ID = "agent2api-local";

export interface Agent2ApiReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface Agent2ApiLatestRelease {
  tagName: string;
  releaseName: string;
  htmlUrl: string;
  publishedAt: string;
  platformAsset: Agent2ApiReleaseAsset | null;
  allAssets: Agent2ApiReleaseAsset[];
}

function pickBestAssetForCurrentPlatform(assets: Agent2ApiReleaseAsset[]): Agent2ApiReleaseAsset | null {
  if (!assets.length) return null;
  const plat = process.platform;
  const arch = process.arch;
  const archMatchers = arch === "arm64" ? [/arm64|aarch64/i] : [/x64|amd64|x86_64|win64/i];

  const scored = assets.map((asset) => {
    const n = asset.name.toLowerCase();
    let score = 0;
    if (plat === "win32") {
      if (n.endsWith(".exe") || n.endsWith(".msi")) score += 100;
      else if (n.includes("win") && n.endsWith(".zip")) score += 70;
      else score -= 100;
    } else if (plat === "darwin") {
      if (n.endsWith(".dmg")) score += 100;
      else if ((n.includes("mac") || n.includes("darwin")) && n.endsWith(".zip")) score += 70;
      else score -= 100;
    } else {
      if (n.endsWith(".appimage") || n.endsWith(".deb")) score += 90;
      else if (n.includes("linux")) score += 60;
      else score -= 100;
    }
    if (archMatchers.some((re) => re.test(n))) score += 25;
    if (n.includes("setup") || n.includes("installer")) score += 10;
    return { asset, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0] && scored[0].score > 0 ? scored[0].asset : assets[0];
}

export async function fetchAgent2ApiLatestRelease(preferredMirrorId?: string): Promise<Agent2ApiLatestRelease> {
  const rawApiUrl = `https://api.github.com/repos/${AGENT2API_REPO}/releases/latest`;
  const { result } = await iterateSmartGithubMirrors(
    rawApiUrl,
    async (cand) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(cand.url, {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "Tedcub-Extension-Helper/1.0",
          },
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          tag_name?: string;
          name?: string;
          html_url?: string;
          published_at?: string;
          assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
        };
        const allAssets: Agent2ApiReleaseAsset[] = (data.assets ?? [])
          .filter((a) => a.name && a.browser_download_url)
          .map((a) => ({
            name: String(a.name),
            size: Number(a.size || 0),
            downloadUrl: String(a.browser_download_url),
          }));
        return {
          tagName: data.tag_name || "latest",
          releaseName: data.name || data.tag_name || "Agent2API Latest",
          htmlUrl: data.html_url || `https://github.com/${AGENT2API_REPO}/releases`,
          publishedAt: data.published_at || "",
          platformAsset: pickBestAssetForCurrentPlatform(allAssets),
          allAssets,
        };
      } finally {
        clearTimeout(timer);
      }
    },
    { preferredMirrorId },
  );
  return result;
}

export async function downloadAgent2ApiWithMirrors(
  downloadDir: string,
  onProgress: (ev: {
    stage: "resolving" | "downloading" | "mirror_fallback" | "done" | "error";
    mirrorLabel?: string;
    fileName?: string;
    downloadedBytes?: number;
    totalBytes?: number;
    percent?: number;
    savedPath?: string;
    tagName?: string;
    message?: string;
  }) => void,
  preferredMirrorId?: string,
): Promise<{ savedPath: string; fileName: string; tagName: string; mirrorUsed: string }> {
  onProgress({ stage: "resolving", message: "正在通过全局 GitHub 镜像源查询 Agent2API 最新版本…" });
  const release = await fetchAgent2ApiLatestRelease(preferredMirrorId);
  const asset = release.platformAsset;
  if (!asset) {
    throw new Error("未在最新 Release 中找到适配当前操作系统的安装包，请前往 GitHub 手动下载。");
  }

  fs.mkdirSync(downloadDir, { recursive: true });
  const safeFileName = path.basename(asset.name).replace(/[^A-Za-z0-9._-]/g, "_") || "agent2api-installer";
  const finalPath = path.join(downloadDir, safeFileName);
  const tmpPath = `${finalPath}.downloading`;

  const { result } = await iterateSmartGithubMirrors(
    asset.downloadUrl,
    async (cand) => {
      onProgress({
        stage: "downloading",
        mirrorLabel: cand.mirrorLabel,
        fileName: safeFileName,
        tagName: release.tagName,
        downloadedBytes: 0,
        totalBytes: asset.size,
        percent: 0,
        message: `正在通过「${cand.mirrorLabel}」下载 ${safeFileName}…`,
      });

      const controller = new AbortController();
      const connectTimer = setTimeout(() => controller.abort(), 16_000);
      try {
        const res = await fetch(cand.url, {
          headers: { "User-Agent": "Tedcub-Extension-Helper/1.0" },
          redirect: "follow",
          signal: controller.signal,
        });
        clearTimeout(connectTimer);
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }
        const totalBytes = Number(res.headers.get("content-length") || asset.size || 0);
        const out = fs.createWriteStream(tmpPath);
        const reader = res.body.getReader();
        let downloadedBytes = 0;
        let lastReportAt = 0;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            out.write(Buffer.from(value));
            downloadedBytes += value.byteLength;
            const now = Date.now();
            if (now - lastReportAt > 180 || downloadedBytes === totalBytes) {
              lastReportAt = now;
              const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
              onProgress({
                stage: "downloading",
                mirrorLabel: cand.mirrorLabel,
                fileName: safeFileName,
                tagName: release.tagName,
                downloadedBytes,
                totalBytes,
                percent,
              });
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.on("finish", resolve);
          out.on("error", reject);
          out.end();
        });

        if (downloadedBytes < 10_000) {
          try { fs.unlinkSync(tmpPath); } catch {}
          throw new Error("下载文件异常偏小或该源无此资源");
        }

        fs.renameSync(tmpPath, finalPath);
        onProgress({
          stage: "done",
          mirrorLabel: cand.mirrorLabel,
          fileName: safeFileName,
          tagName: release.tagName,
          downloadedBytes,
          totalBytes: totalBytes || downloadedBytes,
          percent: 100,
          savedPath: finalPath,
          message: "下载完成！请点击下方「运行安装程序」由系统标准向导安全安装。",
        });
        return {
          savedPath: finalPath,
          fileName: safeFileName,
          tagName: release.tagName,
          mirrorUsed: cand.mirrorLabel,
        };
      } catch (err) {
        clearTimeout(connectTimer);
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        throw err;
      }
    },
    {
      preferredMirrorId,
      onSpeedTestStart: () => {
        onProgress({
          stage: "mirror_fallback",
          message: "官方直连超时/异常，正在并发测速并自动切换至最快的加速镜像源…",
        });
      },
      onMirrorFallback: (failedLabel, reason, nextLabel) => {
        onProgress({
          stage: "mirror_fallback",
          mirrorLabel: failedLabel,
          message: nextLabel
            ? `${failedLabel} 不可用（${reason}），已切换至「${nextLabel}」…`
            : `${failedLabel} 下载失败（${reason}）`,
        });
      },
    },
  );
  return result;
}

export function launchDownloadedInstaller(
  filePath: string,
  allowedDir: string,
  mode: "run" | "reveal",
): void {
  const resolved = path.resolve(filePath);
  const resolvedDir = path.resolve(allowedDir);
  if (!resolved.startsWith(resolvedDir + path.sep) && resolved !== resolvedDir) {
    throw new Error("文件路径不在受控下载目录内，已拒绝启动");
  }
  if (!fs.existsSync(resolved)) {
    throw new Error("安装包文件不存在，请先重新下载");
  }
  const realDir = fs.realpathSync(resolvedDir);
  const realFile = fs.realpathSync(resolved);
  if (!realFile.startsWith(realDir + path.sep)) {
    throw new Error("安装包符号链接超出受控下载目录，已拒绝启动");
  }

  if (process.platform === "win32") {
    if (mode === "reveal") {
      spawn("explorer.exe", [`/select,${realFile}`], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn(
        "powershell.exe",
        ["-NoProfile", "-Command", "Start-Process -FilePath $env:TEDCUB_INSTALLER_PATH"],
        {
          detached: true,
          stdio: "ignore",
          env: { ...process.env, TEDCUB_INSTALLER_PATH: realFile },
        },
      ).unref();
    }
  } else if (process.platform === "darwin") {
    if (mode === "reveal") {
      spawn("open", ["-R", realFile], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("open", [realFile], { detached: true, stdio: "ignore" }).unref();
    }
  } else {
    spawn("xdg-open", [mode === "reveal" ? path.dirname(realFile) : realFile], {
      detached: true,
      stdio: "ignore",
    }).unref();
  }
}

export async function detectAndAdaptAgent2Api(params: {
  gatewayUrl?: string;
  gatewayKey: string;
  standaloneProviders: StandaloneProviderManager;
}): Promise<{
  ok: boolean;
  gatewayUrl: string;
  healthOk: boolean;
  healthDetail?: unknown;
  models: string[];
  providerId: string;
  activePreserved: boolean;
  error?: string;
}> {
  const rawUrl = (params.gatewayUrl || AGENT2API_DEFAULT_URL).trim().replace(/\/+$/, "");
  let originUrl: URL;
  try {
    originUrl = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      gatewayUrl: rawUrl,
      healthOk: false,
      models: [],
      providerId: AGENT2API_STANDALONE_ID,
      activePreserved: true,
      error: "Agent2API 网关地址格式无效，请输入如 http://127.0.0.1:3065",
    };
  }
  if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
    return {
      ok: false,
      gatewayUrl: rawUrl,
      healthOk: false,
      models: [],
      providerId: AGENT2API_STANDALONE_ID,
      activePreserved: true,
      error: "仅支持 http:// 或 https:// 本地网关地址",
    };
  }

  const host = originUrl.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  const baseRoot = `${originUrl.protocol}//${originUrl.host}${originUrl.pathname.replace(/\/v1$/i, "").replace(/\/+$/, "")}`;
  const healthEndpoint = `${baseRoot}/health`;
  const modelsEndpoint = `${baseRoot}/v1/models`;

  let healthDetail: unknown = undefined;
  {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const { response: hRes } = await safeFetchPublicUrl(healthEndpoint, {
        signal: controller.signal,
        allowLoopback: isLoopback,
        maxRedirects: 0,
      });
      if (!hRes.ok) {
        try {
          await hRes.body?.cancel();
        } catch {
          // ignore
        }
        return {
          ok: false,
          gatewayUrl: baseRoot,
          healthOk: false,
          models: [],
          providerId: AGENT2API_STANDALONE_ID,
          activePreserved: true,
          error: `本地网关 ${healthEndpoint} 返回异常状态 HTTP ${hRes.status}，请确认 Agent2API 已正常启动。`,
        };
      }
      const { buffer } = await readResponseBytesCapped(hRes, 64 * 1024);
      const text = buffer.toString("utf8");
      try {
        healthDetail = JSON.parse(text);
      } catch {
        healthDetail = text.slice(0, 200);
      }
    } catch (err) {
      return {
        ok: false,
        gatewayUrl: baseRoot,
        healthOk: false,
        models: [],
        providerId: AGENT2API_STANDALONE_ID,
        activePreserved: true,
        error: `无法连接本地 Agent2API（${healthEndpoint}）：${(err as Error)?.message || "连接被拒绝"}。请先启动 Agent2API。`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  const key = params.gatewayKey.trim();
  const existing = params.standaloneProviders.getById(AGENT2API_STANDALONE_ID);
  const existingOrigin = (() => {
    try {
      return existing?.baseUrl ? new URL(existing.baseUrl).origin : "";
    } catch {
      return "";
    }
  })();
  // Never leak a stored Gateway Key to a different origin than the one it was saved for
  const canReuseKey = Boolean(existing?.apiKey && existingOrigin && existingOrigin === originUrl.origin);
  const effectiveKey = key || (canReuseKey ? existing!.apiKey! : "");
  if (!effectiveKey) {
    return {
      ok: false,
      gatewayUrl: baseRoot,
      healthOk: true,
      healthDetail,
      models: [],
      providerId: AGENT2API_STANDALONE_ID,
      activePreserved: true,
      error: "Agent2API 健康检查已通过，但尚未填写 Gateway Key。请在 Agent2API 界面创建有范围的 Gateway Key 并粘贴到此处。",
    };
  }

  let models: string[] = [];
  {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const { response: mRes } = await safeFetchPublicUrl(modelsEndpoint, {
        headers: {
          Authorization: `Bearer ${effectiveKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
        allowLoopback: isLoopback,
        maxRedirects: 0,
      });
      if (mRes.status === 401 || mRes.status === 403) {
        try {
          await mRes.body?.cancel();
        } catch {
          // ignore
        }
        return {
          ok: false,
          gatewayUrl: baseRoot,
          healthOk: true,
          healthDetail,
          models: [],
          providerId: AGENT2API_STANDALONE_ID,
          activePreserved: true,
          error: `Gateway Key 鉴权失败（HTTP ${mRes.status}），请检查在 Agent2API 中创建的 Key 是否有效或具备模型访问范围。`,
        };
      }
      if (!mRes.ok) {
        try {
          await mRes.body?.cancel();
        } catch {
          // ignore
        }
        return {
          ok: false,
          gatewayUrl: baseRoot,
          healthOk: true,
          healthDetail,
          models: [],
          providerId: AGENT2API_STANDALONE_ID,
          activePreserved: true,
          error: `拉取模型列表失败（${modelsEndpoint} 返回 HTTP ${mRes.status}）。`,
        };
      }
      const { buffer } = await readResponseBytesCapped(mRes, 512 * 1024);
      const payload = JSON.parse(buffer.toString("utf8")) as {
        data?: Array<{ id?: string }>;
        models?: Array<string | { id?: string }>;
      };
      const rawList = Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload.models)
          ? payload.models
          : [];
      models = Array.from(
        new Set(
          rawList
            .map((item) => (typeof item === "string" ? item.trim() : typeof item?.id === "string" ? item.id.trim() : ""))
            .filter(Boolean),
        ),
      );
    } catch (err) {
      return {
        ok: false,
        gatewayUrl: baseRoot,
        healthOk: true,
        healthDetail,
        models: [],
        providerId: AGENT2API_STANDALONE_ID,
        activePreserved: true,
        error: `请求 ${modelsEndpoint} 失败：${(err as Error)?.message || "网络异常"}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  const before = params.standaloneProviders.list();
  const hadActive = before.activeStandaloneProviderId;
  const upsertRes = params.standaloneProviders.upsert({
    id: AGENT2API_STANDALONE_ID,
    name: "Agent2API（本地网关）",
    enabled: true,
    apiProtocol: "openai-completions",
    baseUrl: `${baseRoot}/v1`,
    apiKey: effectiveKey,
    defaultModel: existing?.defaultModel && models.includes(existing.defaultModel) ? existing.defaultModel : models[0] || "",
    models,
  });
  if (upsertRes.error) {
    return {
      ok: false,
      gatewayUrl: baseRoot,
      healthOk: true,
      healthDetail,
      models,
      providerId: AGENT2API_STANDALONE_ID,
      activePreserved: true,
      error: upsertRes.error,
    };
  }
  if (hadActive && hadActive !== AGENT2API_STANDALONE_ID) {
    params.standaloneProviders.setActive(hadActive);
  }

  return {
    ok: true,
    gatewayUrl: baseRoot,
    healthOk: true,
    healthDetail,
    models,
    providerId: AGENT2API_STANDALONE_ID,
    activePreserved: true,
  };
}
