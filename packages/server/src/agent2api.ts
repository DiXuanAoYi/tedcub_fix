import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildGithubCandidateUrls } from "@chat-sop/harness-pi";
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
  const candidates = buildGithubCandidateUrls(rawApiUrl, preferredMirrorId);
  let lastError = "无法获取 Agent2API 最新版本信息";
  for (const cand of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const res = await fetch(cand.url, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "Tedcub-Extension-Helper/1.0",
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `${cand.mirrorLabel}: HTTP ${res.status}`;
        continue;
      }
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
    } catch (err) {
      lastError = `${cand.mirrorLabel}: ${(err as Error)?.message || "超时"}`;
    }
  }
  throw new Error(`获取 Agent2API Releases 失败：${lastError}`);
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
  const safeFileName = asset.name.replace(/[<>:"/\\|?*]/g, "_");
  const finalPath = path.join(downloadDir, safeFileName);
  const tmpPath = `${finalPath}.downloading`;

  const candidates = buildGithubCandidateUrls(asset.downloadUrl, preferredMirrorId);
  let lastErr = "下载失败";
  for (const cand of candidates) {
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
    const connectTimer = setTimeout(() => controller.abort(), 18_000);
    try {
      const res = await fetch(cand.url, {
        headers: { "User-Agent": "Tedcub-Extension-Helper/1.0" },
        redirect: "follow",
        signal: controller.signal,
      });
      clearTimeout(connectTimer);
      if (!res.ok || !res.body) {
        lastErr = `${cand.mirrorLabel}: HTTP ${res.status}`;
        onProgress({
          stage: "mirror_fallback",
          mirrorLabel: cand.mirrorLabel,
          message: `${cand.mirrorLabel} 不可用（HTTP ${res.status}），自动切换下一个镜像源…`,
        });
        continue;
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
        lastErr = `${cand.mirrorLabel}: 下载文件异常偏小（可能是镜像返回了错误页）`;
        onProgress({
          stage: "mirror_fallback",
          mirrorLabel: cand.mirrorLabel,
          message: `${cand.mirrorLabel} 返回内容异常，自动切换下一个镜像源…`,
        });
        continue;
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
      lastErr = `${cand.mirrorLabel}: ${(err as Error)?.message || "网络超时"}`;
      onProgress({
        stage: "mirror_fallback",
        mirrorLabel: cand.mirrorLabel,
        message: `${cand.mirrorLabel} 下载超时或中断，自动切换下一个镜像源…`,
      });
    }
  }

  throw new Error(`所有下载源均失败（${lastErr}），可点击页面上的 GitHub Releases 链接手动下载。`);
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

  if (process.platform === "win32") {
    if (mode === "reveal") {
      spawn("explorer.exe", [`/select,${resolved}`], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("cmd.exe", ["/c", "start", "", resolved], { detached: true, stdio: "ignore" }).unref();
    }
  } else if (process.platform === "darwin") {
    if (mode === "reveal") {
      spawn("open", ["-R", resolved], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("open", [resolved], { detached: true, stdio: "ignore" }).unref();
    }
  } else {
    spawn("xdg-open", [mode === "reveal" ? path.dirname(resolved) : resolved], {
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

  const baseRoot = `${originUrl.protocol}//${originUrl.host}${originUrl.pathname.replace(/\/v1$/i, "").replace(/\/+$/, "")}`;
  const healthEndpoint = `${baseRoot}/health`;
  const modelsEndpoint = `${baseRoot}/v1/models`;

  let healthDetail: unknown = undefined;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const hRes = await fetch(healthEndpoint, { signal: controller.signal });
    clearTimeout(timer);
    if (!hRes.ok) {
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
    const text = await hRes.text();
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
  }

  const key = params.gatewayKey.trim();
  const existing = params.standaloneProviders.getById(AGENT2API_STANDALONE_ID);
  const effectiveKey = key || existing?.apiKey || "";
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
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const mRes = await fetch(modelsEndpoint, {
      headers: {
        Authorization: `Bearer ${effectiveKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (mRes.status === 401 || mRes.status === 403) {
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
    const payload = (await mRes.json()) as { data?: Array<{ id?: string }>; models?: Array<string | { id?: string }> };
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
