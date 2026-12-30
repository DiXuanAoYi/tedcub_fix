export type PermissionRiskLevel = "high" | "medium" | "low";

export interface ExtensionAuditItem {
  permission: string;
  risk: PermissionRiskLevel;
  reasonZh: string;
  reasonEn: string;
}

export interface ExtensionAuditReport {
  id: string;
  name: string;
  overallRisk: PermissionRiskLevel;
  score: number; // 0 (safest) - 100 (highest risk)
  items: ExtensionAuditItem[];
}

const HIGH_RISK_PERMS: Record<string, { zh: string; en: string }> = {
  "<all_urls>": { zh: "可读写所有网站内容与表单", en: "Read/modify all websites" },
  "http://*/*": { zh: "可访问全部 HTTP 站点", en: "Access all HTTP sites" },
  "https://*/*": { zh: "可访问全部 HTTPS 站点", en: "Access all HTTPS sites" },
  cookies: { zh: "可读取登录态 Cookie", en: "Read session cookies" },
  webRequest: { zh: "可拦截或读取网络请求", en: "Inspect/intercept network requests" },
  webRequestBlocking: { zh: "可篡改或阻断网络请求", en: "Modify or block network requests" },
  nativeMessaging: { zh: "可与本机外部程序通信", en: "Communicate with native host binaries" },
  debugger: { zh: "可附加 Chrome 调试器协议", en: "Attach Chrome debugger protocol" },
  proxy: { zh: "可接管浏览器代理设置", en: "Control browser proxy settings" },
};

const MEDIUM_RISK_PERMS: Record<string, { zh: string; en: string }> = {
  tabs: { zh: "可读取所有标签页标题与 URL", en: "Read open tab titles and URLs" },
  history: { zh: "可读取浏览历史记录", en: "Read browsing history" },
  bookmarks: { zh: "可读写收藏夹", en: "Read/write bookmarks" },
  clipboardRead: { zh: "可读取系统剪贴板", en: "Read system clipboard" },
  scripting: { zh: "可在网页中注入执行脚本", en: "Inject scripts into web pages" },
  downloads: { zh: "可管理与触发文件下载", en: "Manage and trigger downloads" },
};

export function auditExtensionPermissions(ext: {
  id: string;
  name: string;
  permissions?: string[];
  hostPermissions?: string[];
}): ExtensionAuditReport {
  const allPerms = Array.from(
    new Set([...(ext.permissions || []), ...(ext.hostPermissions || [])]),
  );
  const items: ExtensionAuditItem[] = [];
  let score = 0;

  for (const p of allPerms) {
    if (HIGH_RISK_PERMS[p] || p.includes("://*/*")) {
      const info = HIGH_RISK_PERMS[p] || {
        zh: "通配域名主机权限",
        en: "Wildcard host permission",
      };
      items.push({ permission: p, risk: "high", reasonZh: info.zh, reasonEn: info.en });
      score += 28;
    } else if (MEDIUM_RISK_PERMS[p]) {
      const info = MEDIUM_RISK_PERMS[p];
      items.push({ permission: p, risk: "medium", reasonZh: info.zh, reasonEn: info.en });
      score += 12;
    } else {
      items.push({
        permission: p,
        risk: "low",
        reasonZh: "常规扩展功能权限",
        reasonEn: "Standard extension capability",
      });
      score += 3;
    }
  }

  const clamped = Math.min(100, score);
  const overallRisk: PermissionRiskLevel =
    clamped >= 45 || items.some((i) => i.risk === "high")
      ? "high"
      : clamped >= 18
        ? "medium"
        : "low";

  return {
    id: ext.id,
    name: ext.name,
    overallRisk,
    score: clamped,
    items,
  };
}
