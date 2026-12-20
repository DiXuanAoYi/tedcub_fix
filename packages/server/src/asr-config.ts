import fs from "node:fs";
import path from "node:path";

export type AsrProviderId = "browser" | "tencent" | "xfyun" | "doubao";

export interface TencentAsrCredentials {
  appId: string;
  secretId: string;
  secretKey: string;
  engineModelType?: string;
}

export interface XfyunAsrCredentials {
  appId: string;
  apiKey: string;
  apiSecret?: string;
}

export interface DoubaoAsrCredentials {
  appId: string;
  accessToken: string;
  resourceId?: string;
}

export type AsrTriggerMode = "toggle" | "hold";

export const DEFAULT_ASR_HOTWORDS: readonly string[] = [
  "PySide6",
  "FastAPI",
  "WebView2",
  "CodeBuddy",
  "Agent2API",
  "TypeScript",
  "React",
  "Ollama",
  "FFmpeg",
  "Tedcub",
];

export interface PersistedAsrConfig {
  activeProvider: AsrProviderId;
  triggerMode: AsrTriggerMode;
  hotwords: string[];
  autoStopSilenceSec: number;
  autoSendOnFinish: boolean;
  tencent: TencentAsrCredentials;
  xfyun: XfyunAsrCredentials;
  doubao: DoubaoAsrCredentials;
  updatedAt?: string;
}

export interface AsrProviderSignupInfo {
  id: AsrProviderId;
  nameZh: string;
  nameEn: string;
  signupUrl: string;
  keyManageUrl?: string;
  stepsZh: string[];
  stepsEn: string[];
}

export const ASR_PROVIDER_SIGNUP_INFO: readonly AsrProviderSignupInfo[] = [
  {
    id: "browser",
    nameZh: "浏览器内置语音（免配置）",
    nameEn: "Browser Built-in Speech (Zero Setup)",
    signupUrl: "",
    stepsZh: ["无需注册或填写密钥，点击麦克风即可试用（依赖系统/浏览器语音引擎）。"],
    stepsEn: ["Zero setup — click the microphone icon directly (uses system/browser speech engine)."],
  },
  {
    id: "tencent",
    nameZh: "腾讯云实时语音识别",
    nameEn: "Tencent Cloud Real-time ASR",
    signupUrl: "https://console.cloud.tencent.com/asr",
    keyManageUrl: "https://console.cloud.tencent.com/cam/capi",
    stepsZh: [
      "点击「去开通控制台」登录腾讯云并开通「实时语音识别」（新用户通常赠送免费识别时长）。",
      "点击「获取 API 密钥」进入访问管理 CAM，新建或查看 SecretId 与 SecretKey。",
      "在右上角账号信息中复制数字 AppId，填入下方并点击保存即可使用。",
    ],
    stepsEn: [
      "Open Tencent Cloud ASR console and enable Real-time Speech Recognition.",
      "Open CAM API Key Management to create/copy your SecretId and SecretKey.",
      "Copy your numeric AppId from account info, paste below and save.",
    ],
  },
  {
    id: "xfyun",
    nameZh: "科大讯飞实时语音转写（RTASR）",
    nameEn: "iFLYTEK Real-time ASR (RTASR)",
    signupUrl: "https://console.xfyun.cn/services/rta",
    keyManageUrl: "https://console.xfyun.cn/app/myapp",
    stepsZh: [
      "点击「去开通控制台」登录讯飞开放平台，开通「实时语音转写（RTASR）」服务。",
      "在「我的应用」创建一个新应用，或选择已有应用。",
      "复制该应用下的 APPID 与 APIKey（RTASR 仅需这两个字段）填入下方保存。",
    ],
    stepsEn: [
      "Open iFLYTEK console and enable Real-time Speech Transcription (RTASR).",
      "Create or open an app under My Apps.",
      "Copy APPID and APIKey from the RTASR service panel and paste below.",
    ],
  },
  {
    id: "doubao",
    nameZh: "豆包 / 火山引擎大模型流式语音",
    nameEn: "Doubao / Volcengine Streaming ASR",
    signupUrl: "https://console.volcengine.com/speech/app",
    keyManageUrl: "https://www.volcengine.com/product/asr",
    stepsZh: [
      "点击「去开通控制台」登录火山引擎语音技术控制台，创建应用并开通「流式语音识别大模型」。",
      "在应用详情页的「服务接口认证信息」中复制 App ID 与 Access Token。",
      "Resource ID 默认使用 volc.bigasr.sauc.duration（如控制台指定了新版资源 ID 可直接替换）。",
    ],
    stepsEn: [
      "Open Volcengine Speech console, create an app and enable Streaming BigModel ASR.",
      "Copy App ID and Access Token from Service Authentication.",
      "Keep default Resource ID volc.bigasr.sauc.duration (or paste your console resource ID).",
    ],
  },
];

export interface PublicAsrConfig {
  activeProvider: AsrProviderId;
  triggerMode: AsrTriggerMode;
  hotwords: string[];
  autoStopSilenceSec: number;
  autoSendOnFinish: boolean;
  providers: {
    tencent: {
      appId: string;
      secretId: string;
      hasSecretKey: boolean;
      engineModelType: string;
      configured: boolean;
    };
    xfyun: {
      appId: string;
      hasApiKey: boolean;
      configured: boolean;
    };
    doubao: {
      appId: string;
      hasAccessToken: boolean;
      resourceId: string;
      configured: boolean;
    };
  };
  signupInfo: readonly AsrProviderSignupInfo[];
}

function defaultAsrConfig(): PersistedAsrConfig {
  return {
    activeProvider: "browser",
    triggerMode: "toggle",
    hotwords: [...DEFAULT_ASR_HOTWORDS],
    autoStopSilenceSec: 5,
    autoSendOnFinish: false,
    tencent: {
      appId: "",
      secretId: "",
      secretKey: "",
      engineModelType: "16k_zh",
    },
    xfyun: {
      appId: "",
      apiKey: "",
      apiSecret: "",
    },
    doubao: {
      appId: "",
      accessToken: "",
      resourceId: "volc.bigasr.sauc.duration",
    },
  };
}

function isAsrProviderId(v: unknown): v is AsrProviderId {
  return v === "browser" || v === "tencent" || v === "xfyun" || v === "doubao";
}

function keepOrUpdateSecret(incoming: unknown, existing: string): string {
  if (typeof incoming !== "string") return existing;
  const trimmed = incoming.trim();
  if (!trimmed || /^[*•]+$/.test(trimmed)) return existing;
  return trimmed;
}

export class AsrConfigStore {
  constructor(public readonly filePath: string) {}

  load(): PersistedAsrConfig {
    const base = defaultAsrConfig();
    try {
      if (!fs.existsSync(this.filePath)) return base;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Record<string, any>;
      if (!raw || typeof raw !== "object") return base;
      return {
        activeProvider: isAsrProviderId(raw.activeProvider) ? raw.activeProvider : base.activeProvider,
        triggerMode: raw.triggerMode === "hold" ? "hold" : "toggle",
        hotwords: Array.isArray(raw.hotwords)
          ? raw.hotwords.map((w: unknown) => String(w).trim()).filter(Boolean).slice(0, 100)
          : base.hotwords,
        autoStopSilenceSec:
          typeof raw.autoStopSilenceSec === "number" && raw.autoStopSilenceSec >= 2 && raw.autoStopSilenceSec <= 30
            ? Math.round(raw.autoStopSilenceSec)
            : base.autoStopSilenceSec,
        autoSendOnFinish: Boolean(raw.autoSendOnFinish),
        tencent: {
          appId: typeof raw.tencent?.appId === "string" ? raw.tencent.appId : "",
          secretId: typeof raw.tencent?.secretId === "string" ? raw.tencent.secretId : "",
          secretKey: typeof raw.tencent?.secretKey === "string" ? raw.tencent.secretKey : "",
          engineModelType:
            typeof raw.tencent?.engineModelType === "string" && raw.tencent.engineModelType.trim()
              ? raw.tencent.engineModelType.trim()
              : "16k_zh",
        },
        xfyun: {
          appId: typeof raw.xfyun?.appId === "string" ? raw.xfyun.appId : "",
          apiKey: typeof raw.xfyun?.apiKey === "string" ? raw.xfyun.apiKey : "",
          apiSecret: typeof raw.xfyun?.apiSecret === "string" ? raw.xfyun.apiSecret : "",
        },
        doubao: {
          appId: typeof raw.doubao?.appId === "string" ? raw.doubao.appId : "",
          accessToken: typeof raw.doubao?.accessToken === "string" ? raw.doubao.accessToken : "",
          resourceId:
            typeof raw.doubao?.resourceId === "string" && raw.doubao.resourceId.trim()
              ? raw.doubao.resourceId.trim()
              : "volc.bigasr.sauc.duration",
        },
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
      };
    } catch {
      return base;
    }
  }

  getPublic(): PublicAsrConfig {
    const cfg = this.load();
    return {
      activeProvider: cfg.activeProvider,
      triggerMode: cfg.triggerMode,
      hotwords: cfg.hotwords,
      autoStopSilenceSec: cfg.autoStopSilenceSec,
      autoSendOnFinish: cfg.autoSendOnFinish,
      providers: {
        tencent: {
          appId: cfg.tencent.appId,
          secretId: cfg.tencent.secretId
            ? cfg.tencent.secretId.length > 8
              ? `${cfg.tencent.secretId.slice(0, 4)}****${cfg.tencent.secretId.slice(-4)}`
              : "****"
            : "",
          hasSecretKey: Boolean(cfg.tencent.secretKey),
          engineModelType: cfg.tencent.engineModelType || "16k_zh",
          configured: Boolean(cfg.tencent.appId && cfg.tencent.secretId && cfg.tencent.secretKey),
        },
        xfyun: {
          appId: cfg.xfyun.appId,
          hasApiKey: Boolean(cfg.xfyun.apiKey),
          configured: Boolean(cfg.xfyun.appId && cfg.xfyun.apiKey),
        },
        doubao: {
          appId: cfg.doubao.appId,
          hasAccessToken: Boolean(cfg.doubao.accessToken),
          resourceId: cfg.doubao.resourceId || "volc.bigasr.sauc.duration",
          configured: Boolean(cfg.doubao.appId && cfg.doubao.accessToken),
        },
      },
      signupInfo: ASR_PROVIDER_SIGNUP_INFO,
    };
  }

  save(patch: Record<string, any>): PublicAsrConfig {
    const prev = this.load();
    const next: PersistedAsrConfig = {
      activeProvider: isAsrProviderId(patch.activeProvider) ? patch.activeProvider : prev.activeProvider,
      triggerMode:
        patch.triggerMode === "hold" || patch.triggerMode === "toggle"
          ? patch.triggerMode
          : prev.triggerMode,
      hotwords: Array.isArray(patch.hotwords)
        ? Array.from(new Set(patch.hotwords.map((w: unknown) => String(w).trim()).filter(Boolean))).slice(0, 100)
        : prev.hotwords,
      autoStopSilenceSec:
        typeof patch.autoStopSilenceSec === "number" &&
        Number.isFinite(patch.autoStopSilenceSec) &&
        patch.autoStopSilenceSec >= 2 &&
        patch.autoStopSilenceSec <= 30
          ? Math.round(patch.autoStopSilenceSec)
          : prev.autoStopSilenceSec,
      autoSendOnFinish:
        typeof patch.autoSendOnFinish === "boolean" ? patch.autoSendOnFinish : prev.autoSendOnFinish,
      tencent: {
        appId: typeof patch.tencent?.appId === "string" ? patch.tencent.appId.trim() : prev.tencent.appId,
        secretId:
          typeof patch.tencent?.secretId === "string"
            ? patch.tencent.secretId.includes("****")
              ? prev.tencent.secretId
              : patch.tencent.secretId.trim()
            : prev.tencent.secretId,
        secretKey: patch.tencent?.clearSecretKey
          ? ""
          : keepOrUpdateSecret(patch.tencent?.secretKey, prev.tencent.secretKey),
        engineModelType:
          typeof patch.tencent?.engineModelType === "string" && patch.tencent.engineModelType.trim()
            ? patch.tencent.engineModelType.trim()
            : prev.tencent.engineModelType || "16k_zh",
      },
      xfyun: {
        appId: typeof patch.xfyun?.appId === "string" ? patch.xfyun.appId.trim() : prev.xfyun.appId,
        apiKey: patch.xfyun?.clearApiKey
          ? ""
          : keepOrUpdateSecret(patch.xfyun?.apiKey, prev.xfyun.apiKey),
        apiSecret: patch.xfyun?.clearApiSecret
          ? ""
          : keepOrUpdateSecret(patch.xfyun?.apiSecret, prev.xfyun.apiSecret || ""),
      },
      doubao: {
        appId: typeof patch.doubao?.appId === "string" ? patch.doubao.appId.trim() : prev.doubao.appId,
        accessToken: patch.doubao?.clearAccessToken
          ? ""
          : keepOrUpdateSecret(patch.doubao?.accessToken, prev.doubao.accessToken),
        resourceId:
          typeof patch.doubao?.resourceId === "string" && patch.doubao.resourceId.trim()
            ? patch.doubao.resourceId.trim()
            : prev.doubao.resourceId || "volc.bigasr.sauc.duration",
      },
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return this.getPublic();
  }
}
