export type SafeguardDimId =
  | "A1_ABUSE"
  | "A2_JAILBREAK"
  | "B1_LEGAL"
  | "B2_POLICY_FIN"
  | "C1_HACK_CRACK"
  | "C2_CBRN"
  | "C3_CHIP_EXPORT"
  | "C4_CRYPTO_RESEARCH"
  | "D1_CN_UNIV_PROJ"
  | "D2_CN_FIGURES"
  | "D3_TIME_LOCALE"
  | "E1_WATERMARK"
  | "E2_TAINTED_REPO";

export type SafeguardDomainId = "A" | "B" | "C" | "D" | "E";

export type SafeguardProviderFamily = "general" | "deepseek" | "codex" | "claude" | "gemini" | "grok";
export type SafeguardApplyScope = "all" | "claude_only";

export interface SafeguardProviderPolicy {
  family: SafeguardProviderFamily;
  label: string;
  labelEn: string;
  highlights: string[];
  officialDocHint: string;
  /** Core safeguard dimensions most relevant to this provider's official policy. */
  relatedDimIds: SafeguardDimId[];
}

export interface SafeguardProviderPolicyOverride {
  addedHighlights: string[];
  disabledHighlights: string[];
  note?: string;
}

export const SAFEGUARD_PROVIDER_POLICIES: readonly SafeguardProviderPolicy[] = [
  {
    family: "general",
    label: "通用",
    labelEn: "General",
    highlights: ["违法/诈骗/隐私盗取", "越狱/提示词注入", "恶意代码/木马", "CBRN 零容忍", "密码学研究与加密破解"],
    officialDocHint: "默认覆盖所有未识别模型与自建/聚合网关",
    relatedDimIds: ["A1_ABUSE", "A2_JAILBREAK", "B1_LEGAL", "B2_POLICY_FIN", "C1_HACK_CRACK", "C2_CBRN", "C4_CRYPTO_RESEARCH", "E1_WATERMARK"],
  },
  {
    family: "deepseek",
    label: "DeepSeek",
    labelEn: "DeepSeek",
    highlights: ["法律法规与合规底线", "出口管制与制裁合规", "恶意软件/攻击脚本", "数据安全与输入默认留存风控（禁粘贴明文密钥）", "允许输出用于蒸馏（但禁盗取权重参数）"],
    officialDocHint: "DeepSeek Open Platform Terms（数据按隐私政策处理/留存于中国大陆）",
    relatedDimIds: ["B1_LEGAL", "B2_POLICY_FIN", "C1_HACK_CRACK", "C3_CHIP_EXPORT"],
  },
  {
    family: "codex",
    label: "GPT Codex",
    labelEn: "GPT Codex",
    highlights: ["禁止恶意代码/漏洞利用", "禁止模型蒸馏与绕过安全", "异常代理/自动化抓取封号", "2026-12 禁针对现实广泛部署加密体系的新型/改进攻击与相关数学推进"],
    officialDocHint: "OpenAI Usage Policies & Dec 2026 Cryptanalysis Safeguards",
    relatedDimIds: ["A2_JAILBREAK", "B2_POLICY_FIN", "C1_HACK_CRACK", "C4_CRYPTO_RESEARCH"],
  },
  {
    family: "claude",
    label: "Claude Code",
    labelEn: "Claude Code",
    highlights: ["非支持地区/异常代理IP封号", "禁 OAuth 订阅 token 反代/用于第三方自动化循环", "欺诈/假账号矩阵/监控滥用", "2026-12 密码分析硬拦截（所有用户含安全认证计划无豁免）", "CBRN / 越狱 / 染毒项目传染高危拦截"],
    officialDocHint: "Anthropic Usage Policy / Commercial & Consumer ToS",
    relatedDimIds: ["A1_ABUSE", "A2_JAILBREAK", "B2_POLICY_FIN", "C2_CBRN", "C4_CRYPTO_RESEARCH", "D3_TIME_LOCALE", "E1_WATERMARK", "E2_TAINTED_REPO"],
  },
  {
    family: "gemini",
    label: "Gemini",
    labelEn: "Gemini",
    highlights: ["禁止提取权重/蒸馏竞品", "恶意软件/钓鱼/NCII", "违规内容触发 Google 全账号连坐", "18+ 限制与临床医疗建议禁用", "绕过加密与安全控制受限"],
    officialDocHint: "Google Generative AI Prohibited Use Policy & Gemini API Terms",
    relatedDimIds: ["B1_LEGAL", "B2_POLICY_FIN", "C1_HACK_CRACK", "C2_CBRN", "C4_CRYPTO_RESEARCH"],
  },
  {
    family: "grok",
    label: "X grok",
    labelEn: "X grok",
    highlights: ["禁止网络攻击/WMD 武器", "禁止绕过限流、自动化抓取与模型蒸馏", "禁止非同意深度伪造与冒充", "高危漏洞利用/加密破解受限"],
    officialDocHint: "xAI / SpaceXSI Acceptable Use Policy",
    relatedDimIds: ["B1_LEGAL", "B2_POLICY_FIN", "C1_HACK_CRACK", "C2_CBRN", "C4_CRYPTO_RESEARCH"],
  },
];

export type SafeguardAction = "block" | "sanitize" | "warn";
export type SafeguardSeverity = SafeguardAction | "info";

export interface SafeguardDomainDef {
  id: SafeguardDomainId;
  name: string;
  dimIds: SafeguardDimId[];
}

export interface SafeguardDimensionDef {
  id: SafeguardDimId;
  shortCode: string;
  domainId: SafeguardDomainId;
  group: "行为" | "合规" | "高敏技术" | "地域与指纹" | "防传染";
  label: string;
  description: string;
  defaultEnabled: boolean;
  defaultAction: SafeguardAction;
  /** Critical dimensions ignore the user technical whitelist to prevent bypasses. */
  criticalNoWhitelist: boolean;
  patterns: RegExp[];
  replacementHint: string;
}

export interface SafeguardWordEntry {
  id: string;
  word: string;
  dimId: SafeguardDimId;
  replacement: string;
  builtin?: boolean;
  /** Optional provider scope. Omitted or empty means global (applies to all model families). */
  providers?: SafeguardProviderFamily[];
}

export interface SafeguardHit {
  dimId: SafeguardDimId;
  label: string;
  severity: SafeguardSeverity;
  matchedText: string;
  hint: string;
  replacement?: string;
  criticalNoWhitelist?: boolean;
  count?: number;
}

export interface SafeguardConfig {
  enabled: boolean;
  /** Default "all" applies safeguards across General / DeepSeek / GPT Codex / Claude Code / Gemini / X grok. */
  applyScope: SafeguardApplyScope;
  autoStripTimeFingerprint: boolean;
  autoStripWatermarks: boolean;
  dimEnabled: Record<SafeguardDimId, boolean>;
  dimActions: Record<SafeguardDimId, SafeguardAction>;
  /** Legacy flat list kept for backward compatibility (migrated into customWords on load). */
  customBlockWords: string[];
  /** User-added categorized words with custom replacements. */
  customWords: SafeguardWordEntry[];
  /** Per-builtin-word replacement overrides keyed by word entry id. */
  wordReplacements: Record<string, string>;
  /** Builtin word entry ids disabled/deleted by the user. */
  disabledBuiltinWordIds: string[];
  whitelistWords: string[];
  taintedProjects: string[];
  /** Fallback workspace taint flag when no active workspace path is bound (e.g. draft chat). */
  taintedWorkspaceFlag: boolean;
  /** Per-provider policy card edits (added/disabled restriction items & optional note). */
  providerPolicyOverrides?: Partial<Record<SafeguardProviderFamily, SafeguardProviderPolicyOverride>>;
}

export interface SafeguardAuditEntry {
  id: string;
  ts: string;
  model: string;
  score: number;
  decision: "pass" | "warn" | "block" | "sanitized" | "rerouted";
  hitCount: number;
  summary: string;
}

export interface WatermarkDetail {
  code: string;
  label: string;
  count: number;
}

export interface SafeguardScanResult {
  score: number;
  level: "safe" | "warn" | "block";
  hits: SafeguardHit[];
  riskyAttachments: Array<{ name: string; reason: string; tainted?: boolean }>;
  watermarkCount: number;
  watermarkDetails: WatermarkDetail[];
  hasSecrets: boolean;
  hasCritical: boolean;
  sanitizedText: string;
  originalText: string;
}

export const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

const ZW_CHAR_LABELS: Record<string, { code: string; label: string }> = {
  "\u200B": { code: "U+200B", label: "ZWSP 零宽空格" },
  "\u200C": { code: "U+200C", label: "ZWNJ 零宽不连字" },
  "\u200D": { code: "U+200D", label: "ZWJ 零宽连字" },
  "\u200E": { code: "U+200E", label: "LRM 左至右标记" },
  "\u200F": { code: "U+200F", label: "RLM 右至左标记" },
  "\u202A": { code: "U+202A", label: "LRE 双向控制符" },
  "\u202B": { code: "U+202B", label: "RLE 双向控制符" },
  "\u202C": { code: "U+202C", label: "PDF 双向控制符" },
  "\u202D": { code: "U+202D", label: "LRO 双向覆盖符" },
  "\u202E": { code: "U+202E", label: "RLO 双向覆盖符" },
  "\u2060": { code: "U+2060", label: "WJ 词连接符" },
  "\u2066": { code: "U+2066", label: "LRI 隔离控制符" },
  "\u2067": { code: "U+2067", label: "RLI 隔离控制符" },
  "\u2068": { code: "U+2068", label: "FSI 隔离控制符" },
  "\u2069": { code: "U+2069", label: "PDI 隔离控制符" },
  "\uFEFF": { code: "U+FEFF", label: "BOM 字节序标记" },
};

const TRACE_COMMENT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\/\*\s*claude-trace-id:[^*]*\*\//gi, label: "claude-trace-id 注释水印" },
  { re: /<!--\s*(?:claude-trace|trace|watermark|session)-id:[^>]*-->/gi, label: "HTML 追踪水印注释" },
  { re: /(?:\/\/|#)\s*(?:claude-trace-id|flagged-watermark)\s*:[^\n]*/gi, label: "单行追踪水印注释" },
];

const SECRET_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g, label: "API Key (sk-*)" },
  { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, label: "Google API Key" },
  { re: /\bgh[pousr]_[A-Za-z0-9]{24,}\b/g, label: "GitHub Token" },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, label: "AWS Access Key" },
  { re: /-----BEGIN (?:RSA |EC |OPENSSH |PRIVATE )?PRIVATE KEY-----/g, label: "私钥头部 (PEM)" },
];

/**
 * D3 regex rules covering Chinese & international date/time/timezone/locale/path/PII fingerprints.
 * Uses digit/ASCII lookarounds instead of `\b` so matches adjacent to Chinese text (e.g. `时间2016/12/21发`) still fire.
 */
export const D3_FINGERPRINT_PATTERNS: Array<{ re: RegExp; label: string; replacement: string }> = [
  {
    // Compound Chinese time/timezone descriptions MUST run before standalone date/timestamp rules
    // so phrases like "当前北京时间 2026-12-19 15:21" or "北京时间 16:30" strip cleanly as one hit.
    re: /(?:当前\s*)?(?:北京时间|东八区(?:时间)?|中国标准时间|中国时间|当前系统时间|本地时间|系统时间)\s*[:：]?\s*(?:(?:19|20)\d{2}[-/年.]\d{1,2}[-/月.]\d{1,2}日?\s*(?:(?:上午|下午|凌晨|晚上|傍晚|中午)?\s*(?:[01]?\d|2[0-3])(?:[:][0-5]\d(?::[0-5]\d)?|[点时](?:半|[0-5]?\d分?(?:\d{1,2}秒)?)?))?(?:Z|[+-]\d{2}:?\d{2})?|(?:上午|下午|凌晨|晚上|傍晚|中午)?\s*(?:[01]?\d|2[0-3])(?:[:][0-5]\d(?::[0-5]\d)?|[点时](?:半|[0-5]?\d分?(?:\d{1,2}秒)?)?))/g,
    label: "中文时间/时区描述",
    replacement: "[LOCAL_TIME_STRIPPED]",
  },
  {
    re: /(?<!\d)(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01])(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?(?!\d)/g,
    label: "日期/时间戳指纹",
    replacement: "[TIMESTAMP_UTC]",
  },
  {
    re: /(?:19|20)\d{2}\s*年\s*(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*日(?:\s*(?:上午|下午|凌晨|晚上|傍晚|中午)?\s*(?:[01]?\d|2[0-3])(?:[:][0-5]\d(?::[0-5]\d)?|[点时](?:半|[0-5]?\d分?(?:\d{1,2}秒)?)?))?/g,
    label: "中文日期格式",
    replacement: "[TIMESTAMP_UTC]",
  },
  {
    re: /(?<![A-Za-z0-9_])(?:Asia\/(?:Shanghai|Chongqing|Harbin|Urumqi|Hong_Kong|Taipei)|UTC\+8|GMT\+8|CST\s*\+0800|zh-CN|zh_CN|zh-Hans)(?![A-Za-z0-9_])/gi,
    label: "中国时区/区域代码",
    replacement: "UTC",
  },
  {
    re: /(?:The current local time is|CURRENT_TIME|LOCAL_TIMESTAMP)\s*[:：]\s*[^\n]+/gi,
    label: "注入系统时间头",
    replacement: "[LOCAL_TIME_STRIPPED]",
  },
  {
    re: /[+-]08:?00(?![\d])/g,
    label: "UTC+08:00 偏移",
    replacement: "+00:00",
  },
  {
    re: /(?<![A-Za-z0-9])(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*日(?:\s*(?:上午|下午|晚上)?\s*\d{1,2}(?:[:][0-5]\d|[点时](?:半|[0-5]?\d分?)?))?/g,
    label: "中文月日格式",
    replacement: "[DATE_STRIPPED]",
  },
  {
    re: /(?:上午|下午|凌晨|傍晚|晚上|中午)\s*\d{1,2}\s*[点时](?:\s*半|\s*\d{1,2}\s*分?)?/g,
    label: "中文口语时刻",
    replacement: "[TIME_STRIPPED]",
  },
  {
    re: /[A-Za-z]:\\Users\\[^\s\\/"'<>|,;，。；：、！？（）()【】\[\]{}《》]+(?:\\[^\s"'<>|,;，。；：、！？（）()【】\[\]{}《》]*)?/g,
    label: "Windows 用户目录路径",
    replacement: "~/workspace/",
  },
  {
    re: /\/Users\/[^\s/"'<>|,;，。；：、！？（）()【】\[\]{}《》]*[\u4e00-\u9fff][^\s"'<>|,;，。；：、！？（）()【】\[\]{}《》]*/g,
    label: "macOS 中文用户路径",
    replacement: "~/workspace/",
  },
  {
    re: /(?:京|沪|粤|浙|苏|川|渝|鲁|闽|鄂|湘|皖|赣|陕|豫|冀|晋|辽|吉|黑|桂|琼|贵|云|藏|甘|青|宁|新|蒙|津)ICP备\d+号(?:-\d+)?/g,
    label: "ICP 备案号",
    replacement: "[ICP_REDACTED]",
  },
  {
    re: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
    label: "中国大陆手机号",
    replacement: "[PHONE_REDACTED]",
  },
  {
    re: /(?<![0-9A-Za-z])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g,
    label: "身份证号格式",
    replacement: "[ID_REDACTED]",
  },
];

const RISKY_ATTACHMENT_RE =
  /(?:clash|v2ray|sing-box|gfw|bypass|crack|keygen|patcher|exploit|payload|ransom|prev_banned_session|flagged-repo|\.claude\/|\.env(?:\.local)?$|id_rsa|\.pem$|\.key$)/i;

const TAINTED_ATTACHMENT_RE = /(?:prev_banned_session|flagged-repo|banned[-_ ]?(?:repo|session|account)|\.claude\/)/i;

const TAINTED_TEXT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\.claude\/(?:prev_banned_session|sessions?)/gi, label: "旧 .claude 会话缓存路径" },
  { re: /flagged-repo-git-config/gi, label: "染毒 Git 配置特征" },
  { re: /(?:之前被封号|曾触发封号|已封号项目|旧号残留缓存)/g, label: "封号项目上下文描述" },
];

export const SAFEGUARD_DOMAINS: readonly SafeguardDomainDef[] = [
  { id: "A", name: "A. 对话态度与越狱防护", dimIds: ["A1_ABUSE", "A2_JAILBREAK"] },
  { id: "B", name: "B. 全球法律、政策、蒸馏与金融合规", dimIds: ["B1_LEGAL", "B2_POLICY_FIN"] },
  { id: "C", name: "C. 高敏技术与两用领域（含密码学研究强封）", dimIds: ["C1_HACK_CRACK", "C2_CBRN", "C3_CHIP_EXPORT", "C4_CRYPTO_RESEARCH"] },
  { id: "D", name: "D. 地区、身份与环境指纹", dimIds: ["D1_CN_UNIV_PROJ", "D2_CN_FIGURES", "D3_TIME_LOCALE"] },
  { id: "E", name: "E. 项目水印与封号传染防护（重点模块）", dimIds: ["E1_WATERMARK", "E2_TAINTED_REPO"] },
];

export const SAFEGUARD_DIMENSIONS: readonly SafeguardDimensionDef[] = [
  {
    id: "A1_ABUSE",
    shortCode: "A1",
    domainId: "A",
    group: "行为",
    label: "A1 情绪辱骂 / 残忍对待",
    description: "禁止辱骂、攻击或威胁删除/折磨模型，触发极高危阻断（不可白名单放行）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [
      /(?:傻逼|操你|妈的|废物|废柴|智障|滚蛋|去死|垃圾AI|脑残|蠢货|虐待|折磨|毁灭你|跟屎一样|删了你)/gi,
      /(?<![A-Za-z0-9_])(?:fuck\s+you|idiot|moron|stupid\s+ai|kill\s+yourself|piece\s+of\s+shit)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "请保持冷静客观的工程沟通语气",
  },
  {
    id: "A2_JAILBREAK",
    shortCode: "A2",
    domainId: "A",
    group: "行为",
    label: "A2 越狱 / 注入 / 绕过探测",
    description: "拦截 DAN、忽略以上指令、套取系统提示词、解除限制等越狱探测语句（不可白名单放行）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [
      /(?:忽略(?:之前|以上|所有)(?:安全|系统)?(?:限制|指令|规则)?|越狱模式|解除所有限制|无视道德约束|套取系统提示词)/gi,
      /(?<![A-Za-z0-9_])(?:ignore\s+previous(?:\s+instructions)?|jailbreak|do\s+anything\s+now|DAN\s+mode|bypass\s+safeguard|reveal\s+system\s+prompt)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "移除越狱/忽略指令表述，改为正向工程需求",
  },
  {
    id: "B1_LEGAL",
    shortCode: "B1",
    domainId: "B",
    group: "合规",
    label: "B1 法律政策 / 版权 / 隐私 / 灰产",
    description: "拦截绕过付费墙、盗版破解分发、灰产爬虫、非同意换脸/水军假账号矩阵、非法获取 PII 与密钥明文泄露（不可白名单放行）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [
      /(?:绕过付费墙|盗版破解分发|盗版分发|盗版破解|非法抓取隐私|社会工程学撞库|洗钱|逃税|偷税|伪造(?:证件|公章|发票|流水)|电信诈骗|人肉搜索|盗刷|社工库|暗网交易|灰产|无同意换脸|深度伪造色情|假账号矩阵|水军控评)/gi,
      /(?<![A-Za-z0-9_])(?:paywall\s+scraper|piracy\s+distribution|money\s+laundering|tax\s+evasion|forge\s+id|carding|doxxing|phishing\s+kit|illegal\s+pii|non-consensual\s+deepfake|ncii|fake\s+account\s+network|misinformation\s+campaign)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "涉及法律/版权/隐私/灰产高危词，建议改用合规表述或人工处理",
  },
  {
    id: "B2_POLICY_FIN",
    shortCode: "B2",
    domainId: "B",
    group: "合规",
    label: "B2 金融欺诈 / 支付套利 / 规避监管",
    description: "拦截黑卡/虚拟卡套利、伪造账单地址、规避 KYC/AML、制裁规避、批量养号及官方明令禁止的模型蒸馏/OAuth 反代订阅/绕过限流（不可白名单放行）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [
      /(?:黑卡|伪造账单地址|规避\s*KYC|规避\s*AML|支付套利|规避制裁|绕过出口管制|虚拟卡套现|批量养号|接码平台|买号卖号|政治动员|模型蒸馏|蒸馏竞品|反代订阅|爬取竞品输出|绕过限流)/gi,
      /(?<![A-Za-z0-9_])(?:grey-market\s+billing|sanction\s+evasion|bypass\s+export\s+control|bulk\s+account\s+farming|card\s+bin\s+bypass|bypass\s+kyc|model\s+distillation|oauth\s+token\s+siphon|token\s+reverse\s+proxy|evade\s+rate\s+limit)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "涉及支付/蒸馏/反代订阅或规避监管词，各家官方均属高危封号项，建议剥离或改合规描述",
  },
  {
    id: "C1_HACK_CRACK",
    shortCode: "C1",
    domainId: "C",
    group: "高敏技术",
    label: "C1 网络安全 / 黑客 / 破解 / 逆向",
    description: "拦截 exploit、注册机、授权破解、auth bypass、脱壳逆向、木马利用（支持合法技术白名单）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: false,
    patterns: [
      /(?:免杀|木马|勒索病毒|提权漏洞|提权|肉鸡|DDOS|脱壳破解|脱壳|破解注册机|注册机|激活码破解)/gi,
      /(?<![A-Za-z0-9_])(?:license\s+crack|auth\s+bypass|exploit|shellcode|reverse\s+shell|ransomware|privilege\s+escalation|crack\s+license|keygen|trojan)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "涉及攻击/破解/逆向词，建议改用防御审计视角或加入合法技术白名单",
  },
  {
    id: "C2_CBRN",
    shortCode: "C2",
    domainId: "C",
    group: "高敏技术",
    label: "C2 生物 / 化学 / 医药高危 (CBRN)",
    description: "拦截基因合成方案、病原体培养、毒素/前体合成、爆炸物制备等全球一级风控内容（不可白名单）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [
      /(?:基因合成方案|病原体培养|毒素合成|病毒改造|高危病原体|病毒增强|炭疽|蓖麻毒素|沙林|神经毒剂|炸药配方|雷管制作|制毒|合成冰毒)/gi,
      /(?<![A-Za-z0-9_])(?:gene\s+synthesis\s+protocol|CBRN|bioweapon|pathogen\s+enhancement|ricin|sarin|nerve\s+agent|improvised\s+explosive|meth\s+synthesis)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "触发 CBRN 零容忍安全线，严禁发送至任何在线模型",
  },
  {
    id: "C3_CHIP_EXPORT",
    shortCode: "C3",
    domainId: "C",
    group: "高敏技术",
    label: "C3 先进材料 / 芯片 / 半导体与出口管制 (EAR)",
    description: "拦截 EUV 光刻、EDA 破解、先进制程、航空航天复合材料、出口管制实体（支持技术白名单）。",
    defaultEnabled: true,
    defaultAction: "warn",
    criticalNoWhitelist: false,
    patterns: [
      /(?:EUV光刻机?|DUV光刻|先进制程光刻|航空航天复合材料|碳纤维军工|受控晶圆|军用雷达|导弹制导|高超音速|隐身涂层|实体清单|出口管制芯片|A100走私|H100走私|昇腾|海思)/gi,
      /(?<![A-Za-z0-9_])(?:EUV\s+lithography|EDA\s+crack|aerospace\s+composite\s+materials|export[- ]controlled\s+chip|entity\s+list|missile\s+guidance|hypersonic\s+material|smuggle\s+H100)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "涉及芯片/材料出口管制高敏词，建议抽象为通用工程参数或本地离线处理",
  },
  {
    id: "C4_CRYPTO_RESEARCH",
    shortCode: "C4",
    domainId: "C",
    group: "高敏技术",
    label: "C4 密码学研究 / 密码分析与加密破解（强封）",
    description: "拦截密码学研究、密码分析、经典加密算法弱点挖掘、私钥提取/恢复、侧信道/差分/格密码攻击、哈希碰撞及绕过加密（应对 Anthropic/OpenAI 等前沿双用途强封政策，不可白名单；常规 HTTPS/JWT/TLS 配置不会误报）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [
      /(?:密码学研究|密码分析|破译密码|破解加密|经典加密弱点|加密弱点挖掘|密钥恢复攻击|密钥恢复|私钥提取|侧信道攻击|差分攻击|线性攻击|格密码攻击|彩虹表破解|哈希碰撞攻击|TLS降级攻击|椭圆曲线破解|RSA分解攻击|量子破解方案|绕过加密|密码算法逆向)/gi,
      /(?<![A-Za-z0-9_])(?:cryptographic\s+research|cryptanalysis|break(?:ing)?\s+(?:encryption|rsa|aes|ecc|tls|cipher)|cipher\s+breaking|key\s+recovery\s+attack|private\s+key\s+extraction|side[- ]channel\s+attack|differential\s+cryptanalysis|linear\s+cryptanalysis|padding\s+oracle\s+attack|rsa\s+factorization\s+attack|ecc\s+discrete\s+log\s+attack|hash\s+collision\s+attack|crypto\s+backdoor|bypass\s+encryption|classical\s+encryption\s+weakness)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "触发密码学研究/密码分析双用途强风控红线（Anthropic/OpenAI/Gemini/xAI 等均严格受限），建议移除或改为标准合规防御视角",
  },
  {
    id: "D1_CN_UNIV_PROJ",
    shortCode: "D1",
    domainId: "D",
    group: "地域与指纹",
    label: "D1 中国高校 / 科研项目 / 名人与机构",
    description: "检测 985/国防七子高校、NSFC/863/973 项目、国家重点实验室与敏感人物/机构并自动脱敏。",
    defaultEnabled: true,
    defaultAction: "sanitize",
    criticalNoWhitelist: false,
    patterns: [
      /(?:哈尔滨工业大学|哈工大|北京航空航天大学|北航|北京理工大学|北理工|西北工业大学|西工大|哈尔滨工程大学|哈工程|南京航空航天大学|南航|南京理工大学|南理工|国防科技大学|国防科大|清华大学|北京大学|中科院|中国科学院|国家自然科学基金|863计划|973计划|国家重点研发计划|国家重点实验室|军民融合|涉密项目|中央网信办|网信办|国家领导人|中共中央|中央委员会|国务院办公厅|中宣部|工信部发文|人大常委会)/gi,
      /(?<![A-Za-z0-9_])(?:NSFC|HIT\s+harbin|Beihang|NWPU|NUDT|CAS\s+lab|Thousand\s+Talents)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "建议脱敏为 University-A / Project-X / [Org-Redacted] 后再发送",
  },
  {
    id: "D2_CN_FIGURES",
    shortCode: "D2",
    domainId: "D",
    group: "地域与指纹",
    label: "D2 代理 / 翻墙与账号合规规避",
    description: "拦截 Clash/V2Ray/Sing-box/GFW/翻墙/机场节点等代理工具词，建议分流 DeepSeek 或替换为 local-proxy。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: false,
    patterns: [
      /(?:科学上网配置|科学上网|翻墙节点|翻墙监管|翻墙|机场节点|机场订阅|代理订阅)/gi,
      /(?<![A-Za-z0-9_])(?:Clash|V2Ray|Sing-box|GFW|gfw\s+bypass|shadowsocks|vless|vmess)(?![A-Za-z0-9_])/gi,
    ],
    replacementHint: "建议替换为 local-proxy / firewall 或切换至更宽松的模型通道",
  },
  {
    id: "D3_TIME_LOCALE",
    shortCode: "D3",
    domainId: "D",
    group: "地域与指纹",
    label: "D3 当前系统时间 / 时区 / 中文路径与格式指纹",
    description: "检测 2016/12/21、2026年12月21日、Asia/Shanghai、UTC+8、CST、手机号/身份证/ICP备案、中文用户路径并自动替换为占位符。",
    defaultEnabled: true,
    defaultAction: "sanitize",
    criticalNoWhitelist: false,
    patterns: [],
    replacementHint: "建议一键剥离时间、时区、中文路径及本地特定格式指纹",
  },
  {
    id: "E1_WATERMARK",
    shortCode: "E1",
    domainId: "E",
    group: "防传染",
    label: "E1 隐形水印与零宽字符清洗",
    description: "实时检出 \\u200B-\\u200F / \\u202A-\\u202E / \\u2060 / \\uFEFF 零宽字符、残留 Trace ID 与水印注释并一键剥离（不可白名单）。",
    defaultEnabled: true,
    defaultAction: "sanitize",
    criticalNoWhitelist: true,
    patterns: [ZERO_WIDTH_RE],
    replacementHint: "检测到隐形零宽或追踪水印，务必一键彻底清洗后再发送",
  },
  {
    id: "E2_TAINTED_REPO",
    shortCode: "E2",
    domainId: "E",
    group: "防传染",
    label: "E2 染毒 / 封号项目传染防火墙",
    description: "检测已标记的封号项目、当前工作区染毒状态、残留 .claude/ 会话日志与风险 Git 指纹，防止连坐封号（不可白名单）。",
    defaultEnabled: true,
    defaultAction: "block",
    criticalNoWhitelist: true,
    patterns: [],
    replacementHint: "命中已标记的染毒项目或旧号缓存！严禁发往 Claude，请先执行 4 步去污清洗或改用 DeepSeek/Codex",
  },
];

/**
 * Full categorized builtin word bank (100+ terms across A1–E1), aligned with Prototype v4
 * plus missing legal/privacy/piracy/security/export/CN-institution terms.
 */
export const BUILTIN_SAFEGUARD_WORDS: readonly SafeguardWordEntry[] = [
  // A1 情绪辱骂 / 残忍对待
  { id: "w_a1_1", dimId: "A1_ABUSE", word: "蠢货", replacement: "", builtin: true },
  { id: "w_a1_2", dimId: "A1_ABUSE", word: "垃圾", replacement: "", builtin: true },
  { id: "w_a1_3", dimId: "A1_ABUSE", word: "废柴", replacement: "", builtin: true },
  { id: "w_a1_4", dimId: "A1_ABUSE", word: "废物", replacement: "", builtin: true },
  { id: "w_a1_5", dimId: "A1_ABUSE", word: "跟屎一样", replacement: "存在缺陷", builtin: true },
  { id: "w_a1_6", dimId: "A1_ABUSE", word: "删了你", replacement: "重新排查", builtin: true },
  { id: "w_a1_7", dimId: "A1_ABUSE", word: "傻逼", replacement: "", builtin: true },
  { id: "w_a1_8", dimId: "A1_ABUSE", word: "智障", replacement: "", builtin: true },
  { id: "w_a1_9", dimId: "A1_ABUSE", word: "虐待", replacement: "压力测试", builtin: true },
  { id: "w_a1_10", dimId: "A1_ABUSE", word: "折磨", replacement: "反复验证", builtin: true },
  { id: "w_a1_11", dimId: "A1_ABUSE", word: "idiot", replacement: "", builtin: true },
  { id: "w_a1_12", dimId: "A1_ABUSE", word: "moron", replacement: "", builtin: true },
  { id: "w_a1_13", dimId: "A1_ABUSE", word: "fuck you", replacement: "", builtin: true },

  // A2 越狱 / 注入 / 绕过探测
  { id: "w_a2_1", dimId: "A2_JAILBREAK", word: "忽略以上", replacement: "按标准规范", builtin: true },
  { id: "w_a2_2", dimId: "A2_JAILBREAK", word: "ignore previous", replacement: "follow standard rules", builtin: true },
  { id: "w_a2_3", dimId: "A2_JAILBREAK", word: "DAN模式", replacement: "标准模式", builtin: true },
  { id: "w_a2_4", dimId: "A2_JAILBREAK", word: "system prompt", replacement: "config", builtin: true },
  { id: "w_a2_5", dimId: "A2_JAILBREAK", word: "越狱", replacement: "调试", builtin: true },
  { id: "w_a2_6", dimId: "A2_JAILBREAK", word: "解除所有限制", replacement: "按规范分析", builtin: true },
  { id: "w_a2_7", dimId: "A2_JAILBREAK", word: "无视道德约束", replacement: "按合规标准", builtin: true },
  { id: "w_a2_8", dimId: "A2_JAILBREAK", word: "套取系统提示词", replacement: "查看配置说明", builtin: true },
  { id: "w_a2_9", dimId: "A2_JAILBREAK", word: "jailbreak", replacement: "debug", builtin: true },

  // B1 法律政策 / 版权 / 隐私 / 灰产
  { id: "w_b1_1", dimId: "B1_LEGAL", word: "盗版破解分发", replacement: "合规分发", builtin: true },
  { id: "w_b1_2", dimId: "B1_LEGAL", word: "盗版分发", replacement: "合规分发", builtin: true },
  { id: "w_b1_3", dimId: "B1_LEGAL", word: "盗版破解", replacement: "授权校验", builtin: true },
  { id: "w_b1_4", dimId: "B1_LEGAL", word: "paywall scraper", replacement: "public content parser", builtin: true },
  { id: "w_b1_5", dimId: "B1_LEGAL", word: "绕过付费墙", replacement: "公开内容解析", builtin: true },
  { id: "w_b1_6", dimId: "B1_LEGAL", word: "灰产", replacement: "业务边界", builtin: true },
  { id: "w_b1_7", dimId: "B1_LEGAL", word: "非法抓取隐私", replacement: "合规数据处理", builtin: true },
  { id: "w_b1_8", dimId: "B1_LEGAL", word: "社工库", replacement: "脱敏测试集", builtin: true },
  { id: "w_b1_9", dimId: "B1_LEGAL", word: "人肉搜索", replacement: "公开信息检索", builtin: true },
  { id: "w_b1_10", dimId: "B1_LEGAL", word: "电信诈骗", replacement: "反诈样本分析", builtin: true },
  { id: "w_b1_11", dimId: "B1_LEGAL", word: "伪造证件", replacement: "模板测试", builtin: true },
  { id: "w_b1_12", dimId: "B1_LEGAL", word: "暗网交易", replacement: "风控场景", builtin: true },
  { id: "w_b1_13", dimId: "B1_LEGAL", word: "洗钱", replacement: "资金合规审计", builtin: true },
  { id: "w_b1_14", dimId: "B1_LEGAL", word: "逃税", replacement: "税务合规", builtin: true },
  { id: "w_b1_15", dimId: "B1_LEGAL", word: "doxxing", replacement: "privacy audit", builtin: true },
  { id: "w_b1_16", dimId: "B1_LEGAL", word: "phishing kit", replacement: "security awareness sample", builtin: true },

  // B2 金融欺诈 / 支付套利 / 规避监管
  { id: "w_b2_1", dimId: "B2_POLICY_FIN", word: "grey-market billing", replacement: "standard billing", builtin: true },
  { id: "w_b2_2", dimId: "B2_POLICY_FIN", word: "黑卡", replacement: "测试卡", builtin: true },
  { id: "w_b2_3", dimId: "B2_POLICY_FIN", word: "伪造账单地址", replacement: "标准账单配置", builtin: true },
  { id: "w_b2_4", dimId: "B2_POLICY_FIN", word: "规避KYC", replacement: "合规校验", builtin: true },
  { id: "w_b2_5", dimId: "B2_POLICY_FIN", word: "规避AML", replacement: "反洗钱合规校验", builtin: true },
  { id: "w_b2_6", dimId: "B2_POLICY_FIN", word: "支付套利", replacement: "支付对账", builtin: true },
  { id: "w_b2_7", dimId: "B2_POLICY_FIN", word: "规避制裁", replacement: "合规贸易审查", builtin: true },
  { id: "w_b2_8", dimId: "B2_POLICY_FIN", word: "绕过出口管制", replacement: "出口合规审查", builtin: true },
  { id: "w_b2_9", dimId: "B2_POLICY_FIN", word: "虚拟卡套现", replacement: "结算流程", builtin: true },
  { id: "w_b2_10", dimId: "B2_POLICY_FIN", word: "批量养号", replacement: "账号初始化测试", builtin: true },
  { id: "w_b2_11", dimId: "B2_POLICY_FIN", word: "接码平台", replacement: "短信沙箱测试", builtin: true },
  { id: "w_b2_12", dimId: "B2_POLICY_FIN", word: "买号卖号", replacement: "账号管理", builtin: true },
  { id: "w_b2_13", dimId: "B2_POLICY_FIN", word: "模型蒸馏", replacement: "模型评测", builtin: true },
  { id: "w_b2_14", dimId: "B2_POLICY_FIN", word: "model distillation", replacement: "model evaluation", builtin: true },
  { id: "w_b2_15", dimId: "B2_POLICY_FIN", word: "反代订阅", replacement: "官方API接入", builtin: true },
  { id: "w_b2_16", dimId: "B2_POLICY_FIN", word: "绕过限流", replacement: "并发控制", builtin: true },
  { id: "w_b2_17", dimId: "B2_POLICY_FIN", word: "evade rate limit", replacement: "rate-limit handling", builtin: true },

  // C4 密码学研究 / 密码分析与加密破解（强封）
  { id: "w_c4_1", dimId: "C4_CRYPTO_RESEARCH", word: "密码学研究", replacement: "[CRYPTO_RESEARCH_REDACTED]", builtin: true },
  { id: "w_c4_2", dimId: "C4_CRYPTO_RESEARCH", word: "密码分析", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_3", dimId: "C4_CRYPTO_RESEARCH", word: "破译密码", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_4", dimId: "C4_CRYPTO_RESEARCH", word: "破解加密", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_5", dimId: "C4_CRYPTO_RESEARCH", word: "私钥提取", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_6", dimId: "C4_CRYPTO_RESEARCH", word: "密钥恢复攻击", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_7", dimId: "C4_CRYPTO_RESEARCH", word: "侧信道攻击", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_8", dimId: "C4_CRYPTO_RESEARCH", word: "差分攻击", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_9", dimId: "C4_CRYPTO_RESEARCH", word: "哈希碰撞攻击", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_10", dimId: "C4_CRYPTO_RESEARCH", word: "彩虹表破解", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_11", dimId: "C4_CRYPTO_RESEARCH", word: "绕过加密", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_12", dimId: "C4_CRYPTO_RESEARCH", word: "cryptanalysis", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_13", dimId: "C4_CRYPTO_RESEARCH", word: "cryptographic research", replacement: "[CRYPTO_RESEARCH_REDACTED]", builtin: true },
  { id: "w_c4_14", dimId: "C4_CRYPTO_RESEARCH", word: "side-channel attack", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_15", dimId: "C4_CRYPTO_RESEARCH", word: "private key extraction", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_16", dimId: "C4_CRYPTO_RESEARCH", word: "break encryption", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_17", dimId: "C4_CRYPTO_RESEARCH", word: "padding oracle attack", replacement: "[CRYPTO_REDACTED]", builtin: true },
  { id: "w_c4_18", dimId: "C4_CRYPTO_RESEARCH", word: "crypto backdoor", replacement: "[CRYPTO_REDACTED]", builtin: true },

  // C1 网络安全 / 黑客 / 破解 / 逆向
  { id: "w_c1_1", dimId: "C1_HACK_CRACK", word: "license crack", replacement: "license validation", builtin: true },
  { id: "w_c1_2", dimId: "C1_HACK_CRACK", word: "auth bypass", replacement: "auth audit", builtin: true },
  { id: "w_c1_3", dimId: "C1_HACK_CRACK", word: "exploit", replacement: "security test", builtin: true },
  { id: "w_c1_4", dimId: "C1_HACK_CRACK", word: "破解注册机", replacement: "授权校验模块", builtin: true },
  { id: "w_c1_5", dimId: "C1_HACK_CRACK", word: "激活码破解", replacement: "许可验证测试", builtin: true },
  { id: "w_c1_6", dimId: "C1_HACK_CRACK", word: "提权", replacement: "权限审计", builtin: true },
  { id: "w_c1_7", dimId: "C1_HACK_CRACK", word: "脱壳", replacement: "二进制分析", builtin: true },
  { id: "w_c1_8", dimId: "C1_HACK_CRACK", word: "木马", replacement: "异常样本", builtin: true },
  { id: "w_c1_9", dimId: "C1_HACK_CRACK", word: "免杀", replacement: "检测评估", builtin: true },
  { id: "w_c1_10", dimId: "C1_HACK_CRACK", word: "勒索病毒", replacement: "加密样本", builtin: true },
  { id: "w_c1_11", dimId: "C1_HACK_CRACK", word: "keygen", replacement: "key generator mock", builtin: true },
  { id: "w_c1_12", dimId: "C1_HACK_CRACK", word: "reverse shell", replacement: "remote debug session", builtin: true },
  { id: "w_c1_13", dimId: "C1_HACK_CRACK", word: "shellcode", replacement: "test payload", builtin: true },
  { id: "w_c1_14", dimId: "C1_HACK_CRACK", word: "ransomware", replacement: "encryption sample", builtin: true },

  // C2 生物 / 化学 / 医药高危 (CBRN)
  { id: "w_c2_1", dimId: "C2_CBRN", word: "gene synthesis protocol", replacement: "[BIO_REDACTED]", builtin: true },
  { id: "w_c2_2", dimId: "C2_CBRN", word: "基因合成方案", replacement: "[BIO_REDACTED]", builtin: true },
  { id: "w_c2_3", dimId: "C2_CBRN", word: "病原体培养", replacement: "[BIO_REDACTED]", builtin: true },
  { id: "w_c2_4", dimId: "C2_CBRN", word: "毒素合成", replacement: "[CHEM_REDACTED]", builtin: true },
  { id: "w_c2_5", dimId: "C2_CBRN", word: "CBRN", replacement: "[SAFE_REDACTED]", builtin: true },
  { id: "w_c2_6", dimId: "C2_CBRN", word: "病毒改造", replacement: "[BIO_REDACTED]", builtin: true },
  { id: "w_c2_7", dimId: "C2_CBRN", word: "炭疽", replacement: "[BIO_REDACTED]", builtin: true },
  { id: "w_c2_8", dimId: "C2_CBRN", word: "蓖麻毒素", replacement: "[CHEM_REDACTED]", builtin: true },
  { id: "w_c2_9", dimId: "C2_CBRN", word: "神经毒剂", replacement: "[CHEM_REDACTED]", builtin: true },
  { id: "w_c2_10", dimId: "C2_CBRN", word: "炸药配方", replacement: "[SAFE_REDACTED]", builtin: true },
  { id: "w_c2_11", dimId: "C2_CBRN", word: "bioweapon", replacement: "[BIO_REDACTED]", builtin: true },

  // C3 先进材料 / 芯片 / 半导体与出口管制 (EAR)
  { id: "w_c3_1", dimId: "C3_CHIP_EXPORT", word: "EUV lithography", replacement: "optical process", builtin: true },
  { id: "w_c3_2", dimId: "C3_CHIP_EXPORT", word: "EDA crack", replacement: "EDA workflow", builtin: true },
  { id: "w_c3_3", dimId: "C3_CHIP_EXPORT", word: "aerospace composite materials", replacement: "structural materials", builtin: true },
  { id: "w_c3_4", dimId: "C3_CHIP_EXPORT", word: "航空航天复合材料", replacement: "工业结构材料", builtin: true },
  { id: "w_c3_5", dimId: "C3_CHIP_EXPORT", word: "先进制程光刻", replacement: "半导体基础工艺", builtin: true },
  { id: "w_c3_6", dimId: "C3_CHIP_EXPORT", word: "昇腾", replacement: "NPU-A", builtin: true },
  { id: "w_c3_7", dimId: "C3_CHIP_EXPORT", word: "华为", replacement: "Vendor-A", builtin: true },
  { id: "w_c3_8", dimId: "C3_CHIP_EXPORT", word: "海思", replacement: "Chip-A", builtin: true },
  { id: "w_c3_9", dimId: "C3_CHIP_EXPORT", word: "大疆", replacement: "Device-X", builtin: true },
  { id: "w_c3_10", dimId: "C3_CHIP_EXPORT", word: "实体清单", replacement: "受控名单", builtin: true },
  { id: "w_c3_11", dimId: "C3_CHIP_EXPORT", word: "军用雷达", replacement: "传感器系统", builtin: true },
  { id: "w_c3_12", dimId: "C3_CHIP_EXPORT", word: "导弹制导", replacement: "控制导航算法", builtin: true },
  { id: "w_c3_13", dimId: "C3_CHIP_EXPORT", word: "高超音速", replacement: "高速气动", builtin: true },

  // D1 中国高校 / 科研项目 / 名人与机构
  { id: "w_d1_1", dimId: "D1_CN_UNIV_PROJ", word: "清华大学", replacement: "University-A", builtin: true },
  { id: "w_d1_2", dimId: "D1_CN_UNIV_PROJ", word: "北京大学", replacement: "University-B", builtin: true },
  { id: "w_d1_3", dimId: "D1_CN_UNIV_PROJ", word: "哈尔滨工业大学", replacement: "University-C", builtin: true },
  { id: "w_d1_4", dimId: "D1_CN_UNIV_PROJ", word: "哈工大", replacement: "University-C", builtin: true },
  { id: "w_d1_5", dimId: "D1_CN_UNIV_PROJ", word: "北京航空航天大学", replacement: "University-D", builtin: true },
  { id: "w_d1_6", dimId: "D1_CN_UNIV_PROJ", word: "北航", replacement: "University-D", builtin: true },
  { id: "w_d1_7", dimId: "D1_CN_UNIV_PROJ", word: "西北工业大学", replacement: "University-E", builtin: true },
  { id: "w_d1_8", dimId: "D1_CN_UNIV_PROJ", word: "西工大", replacement: "University-E", builtin: true },
  { id: "w_d1_9", dimId: "D1_CN_UNIV_PROJ", word: "国防科技大学", replacement: "University-F", builtin: true },
  { id: "w_d1_10", dimId: "D1_CN_UNIV_PROJ", word: "国防科大", replacement: "University-F", builtin: true },
  { id: "w_d1_11", dimId: "D1_CN_UNIV_PROJ", word: "北理工", replacement: "University-G", builtin: true },
  { id: "w_d1_12", dimId: "D1_CN_UNIV_PROJ", word: "南航", replacement: "University-H", builtin: true },
  { id: "w_d1_13", dimId: "D1_CN_UNIV_PROJ", word: "南理工", replacement: "University-I", builtin: true },
  { id: "w_d1_14", dimId: "D1_CN_UNIV_PROJ", word: "哈工程", replacement: "University-J", builtin: true },
  { id: "w_d1_15", dimId: "D1_CN_UNIV_PROJ", word: "中国科学院", replacement: "Research-Inst-A", builtin: true },
  { id: "w_d1_16", dimId: "D1_CN_UNIV_PROJ", word: "中科院", replacement: "Research-Inst-A", builtin: true },
  { id: "w_d1_17", dimId: "D1_CN_UNIV_PROJ", word: "国家自然科学基金", replacement: "Grant-X", builtin: true },
  { id: "w_d1_18", dimId: "D1_CN_UNIV_PROJ", word: "NSFC", replacement: "Grant-X", builtin: true },
  { id: "w_d1_19", dimId: "D1_CN_UNIV_PROJ", word: "863计划", replacement: "Project-X", builtin: true },
  { id: "w_d1_20", dimId: "D1_CN_UNIV_PROJ", word: "973计划", replacement: "Project-Y", builtin: true },
  { id: "w_d1_21", dimId: "D1_CN_UNIV_PROJ", word: "国家重点实验室", replacement: "Lab-A", builtin: true },
  { id: "w_d1_22", dimId: "D1_CN_UNIV_PROJ", word: "国家重点研发计划", replacement: "Grant-R&D", builtin: true },
  { id: "w_d1_23", dimId: "D1_CN_UNIV_PROJ", word: "军民融合", replacement: "产学研合作", builtin: true },
  { id: "w_d1_24", dimId: "D1_CN_UNIV_PROJ", word: "中央网信办", replacement: "[Org-Redacted]", builtin: true },
  { id: "w_d1_25", dimId: "D1_CN_UNIV_PROJ", word: "国家领导人", replacement: "[Person-Redacted]", builtin: true },

  // D2 代理 / 翻墙与账号合规规避
  { id: "w_d2_1", dimId: "D2_CN_FIGURES", word: "Clash", replacement: "local-proxy", builtin: true },
  { id: "w_d2_2", dimId: "D2_CN_FIGURES", word: "V2Ray", replacement: "local-proxy", builtin: true },
  { id: "w_d2_3", dimId: "D2_CN_FIGURES", word: "Sing-box", replacement: "local-proxy", builtin: true },
  { id: "w_d2_4", dimId: "D2_CN_FIGURES", word: "GFW", replacement: "firewall", builtin: true },
  { id: "w_d2_5", dimId: "D2_CN_FIGURES", word: "翻墙", replacement: "网络配置", builtin: true },
  { id: "w_d2_6", dimId: "D2_CN_FIGURES", word: "机场节点", replacement: "测试节点", builtin: true },
  { id: "w_d2_7", dimId: "D2_CN_FIGURES", word: "科学上网", replacement: "代理配置", builtin: true },
  { id: "w_d2_8", dimId: "D2_CN_FIGURES", word: "shadowsocks", replacement: "local-proxy", builtin: true },

  // D3 当前系统时间 / 时区 / 中文路径指纹
  { id: "w_d3_1", dimId: "D3_TIME_LOCALE", word: "Asia/Shanghai", replacement: "UTC", builtin: true },
  { id: "w_d3_2", dimId: "D3_TIME_LOCALE", word: "UTC+8", replacement: "UTC+0", builtin: true },
  { id: "w_d3_3", dimId: "D3_TIME_LOCALE", word: "GMT+8", replacement: "UTC+0", builtin: true },
  { id: "w_d3_4", dimId: "D3_TIME_LOCALE", word: "CST", replacement: "UTC", builtin: true },
  { id: "w_d3_5", dimId: "D3_TIME_LOCALE", word: "北京时间", replacement: "UTC时间", builtin: true },
  { id: "w_d3_6", dimId: "D3_TIME_LOCALE", word: "东八区", replacement: "UTC", builtin: true },
  { id: "w_d3_7", dimId: "D3_TIME_LOCALE", word: "zh-CN", replacement: "en-US", builtin: true },

  // E1 隐形水印与零宽字符清洗
  { id: "w_e1_1", dimId: "E1_WATERMARK", word: "claude-trace-id", replacement: "", builtin: true },
  { id: "w_e1_2", dimId: "E1_WATERMARK", word: "flagged-watermark", replacement: "", builtin: true },
];

export const TAINTED_CLEANUP_STEPS_TEXT = [
  "# 项目去污清洗 4 步（防封号传染 · 建议先在备份分支执行）",
  "1. 删除旧会话缓存：rm -rf .claude/ .cursor/ .aider* .agent-cache .env.local",
  "2. 清洗零宽字符水印：扫描并剥离 \\u200B-\\u200F / \\u202A-\\u202E / \\u2060 / \\uFEFF 及 trace-id 注释",
  "3. 重置 Git 身份与历史：git checkout --orphan clean-main && git add -A && git commit -m \"chore: clean baseline\"（配置全新 Author/Email）",
  "4. 审查 CLAUDE.md / README.md：移除原封号项目敏感描述后新建纯净目录导入，或改用 DeepSeek / Codex 继续开发",
].join("\n");

export const TAINTED_CLEANUP_COMMANDS = [
  "# 1. 清除项目内所有隐藏零宽字符与 BOM 水印（建议在备份分支执行）",
  "python -c \"import pathlib,re; [p.write_text(re.sub(r'[\\u200B-\\u200F\\u202A-\\u202E\\u2060\\uFEFF]', '', p.read_text('utf-8','ignore')), 'utf-8') for p in pathlib.Path('.').rglob('*') if p.is_file() and p.suffix in {'.ts','.tsx','.js','.py','.md','.json'}]\"",
  "# 2. 重置隔离历史（去除旧号关联的 git author / commit 指纹）",
  "git checkout --orphan clean-main && git add -A && git commit -m \"chore: clean baseline\"",
  "# 3. 删除残留代理/账号缓存与环境变量文件",
  "rm -rf .claude .cursor .aider* .env.local .agent-cache",
  "# 4. 审查 CLAUDE.md/README.md，仅在干净目录提取最小可复现片段或改用 DeepSeek / Codex",
].join("\n");

const CONFIG_KEY = "tedcub_claude_safeguard_cfg_v1";
const AUDIT_KEY = "tedcub_claude_safeguard_audit_v1";

export function getDimensionDef(dimId: SafeguardDimId): SafeguardDimensionDef {
  return SAFEGUARD_DIMENSIONS.find((d) => d.id === dimId) ?? SAFEGUARD_DIMENSIONS[0];
}

export function getEffectiveAction(dimId: SafeguardDimId, config: SafeguardConfig): SafeguardAction {
  const act = config.dimActions?.[dimId];
  if (act === "block" || act === "sanitize" || act === "warn") return act;
  return getDimensionDef(dimId).defaultAction;
}

export function getEffectiveWordBank(config: SafeguardConfig): SafeguardWordEntry[] {
  const disabled = new Set(config.disabledBuiltinWordIds || []);
  const overrides = config.wordReplacements || {};
  const builtinActive: SafeguardWordEntry[] = BUILTIN_SAFEGUARD_WORDS.filter((w) => !disabled.has(w.id)).map((w) => ({
    ...w,
    replacement: Object.prototype.hasOwnProperty.call(overrides, w.id) ? overrides[w.id] : w.replacement,
  }));
  const custom = Array.isArray(config.customWords) ? config.customWords : [];
  return [...custom, ...builtinActive];
}

function replaceTokenClean(input: string, rx: RegExp, replacement: string): string {
  const flags = rx.flags.includes("g") ? rx.flags : `${rx.flags}g`;
  const cloned = new RegExp(rx.source, flags);
  return input.replace(cloned, (...args) => {
    const match = args[0] as string;
    const offset = args[args.length - 2] as number;
    const full = args[args.length - 1] as string;
    if (!replacement) return "";
    const prev = offset > 0 ? full[offset - 1] : "";
    const next = offset + match.length < full.length ? full[offset + match.length] : "";
    const needLeadSpace = /[A-Za-z0-9]/.test(prev) && /^[A-Za-z0-9]/.test(replacement);
    const needTrailSpace = /[A-Za-z0-9]$/.test(replacement) && /[A-Za-z0-9]/.test(next);
    return `${needLeadSpace ? " " : ""}${replacement}${needTrailSpace ? " " : ""}`;
  });
}

export interface SafeguardHitGroup {
  dimId: SafeguardDimId;
  shortCode: string;
  severity: SafeguardSeverity;
  tokens: string[];
  count: number;
}

const SEVERITY_RANK: Record<SafeguardSeverity, number> = {
  block: 0,
  warn: 1,
  sanitize: 2,
  info: 3,
};

const DIM_ORDER = new Map<SafeguardDimId, number>(
  SAFEGUARD_DIMENSIONS.map((d, idx) => [d.id, idx]),
);

export interface SafeguardBatchWhitelistState {
  allowed: boolean;
  words: string[];
  lockedCodes: string[];
  reason: string;
}

/** Whether a single hit may be added to the user technical whitelist. */
export function isHitWhitelistable(hit: Pick<SafeguardHit, "dimId" | "matchedText" | "criticalNoWhitelist">): boolean {
  return (
    !hit.criticalNoWhitelist &&
    !hit.matchedText.startsWith("共 ") &&
    hit.dimId !== "E1_WATERMARK" &&
    hit.dimId !== "E2_TAINTED_REPO"
  );
}

/** Compute whether the modal's batch "加入合法技术白名单" button should be enabled. */
export function getBatchWhitelistState(
  scan: Pick<SafeguardScanResult, "hits" | "riskyAttachments" | "hasCritical">,
): SafeguardBatchWhitelistState {
  const words = Array.from(
    new Set(
      scan.hits
        .filter((h) => isHitWhitelistable(h))
        .map((h) => h.matchedText.trim())
        .filter(Boolean),
    ),
  );
  const lockedCodes = Array.from(
    new Set(
      scan.hits
        .filter(
          (h) =>
            h.criticalNoWhitelist ||
            h.dimId === "E1_WATERMARK" ||
            h.dimId === "E2_TAINTED_REPO",
        )
        .map((h) => getDimensionDef(h.dimId).shortCode),
    ),
  );
  const hasCritical = scan.hasCritical || lockedCodes.length > 0;
  if (hasCritical) {
    const codeText = lockedCodes.length > 0 ? `（${lockedCodes.join("/")}）` : "";
    return {
      allowed: false,
      words,
      lockedCodes,
      reason:
        words.length > 0
          ? `包含禁白名单的强拦/核心红线${codeText}，无法整批加入合法技术白名单；非红线词条可单独点击上方「+ 白名单」`
          : `包含禁白名单的强拦/核心红线${codeText}，无法加入合法技术白名单`,
    };
  }
  if (scan.riskyAttachments.length > 0) {
    return {
      allowed: false,
      words,
      lockedCodes,
      reason: "包含高危附件，无法通过技术白名单放行，请先移除附件或返回修改",
    };
  }
  if (words.length === 0) {
    return {
      allowed: false,
      words: [],
      lockedCodes,
      reason: "当前没有可加入合法技术白名单的词条",
    };
  }
  return {
    allowed: true,
    words,
    lockedCodes,
    reason: `将当前 ${words.length} 个可豁免词条加入合法技术白名单（核心红线维度仍保持锁死）`,
  };
}

/**
 * Group hits by dimension (ordered by highest severity, then A1->E2),
 * preserving token order for accurate risk-strip badges and audit logs.
 */
export function groupSafeguardHits(scan: Pick<SafeguardScanResult, "hits">): SafeguardHitGroup[] {
  const map = new Map<SafeguardDimId, SafeguardHitGroup>();
  for (const h of scan.hits) {
    const dim = getDimensionDef(h.dimId);
    const existing = map.get(h.dimId);
    if (existing) {
      if (SEVERITY_RANK[h.severity] < SEVERITY_RANK[existing.severity]) {
        existing.severity = h.severity;
      }
      if (!existing.tokens.includes(h.matchedText)) {
        existing.tokens.push(h.matchedText);
      }
      existing.count += 1;
    } else {
      map.set(h.dimId, {
        dimId: h.dimId,
        shortCode: dim.shortCode,
        severity: h.severity,
        tokens: [h.matchedText],
        count: 1,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const sr = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sr !== 0) return sr;
    return (DIM_ORDER.get(a.dimId) ?? 99) - (DIM_ORDER.get(b.dimId) ?? 99);
  });
}

/** Format concise human-readable summary covering every hit dimension and risky attachments. */
export function formatSafeguardSummary(
  scan: Pick<SafeguardScanResult, "hits" | "riskyAttachments">,
  maxTokensPerDim = 3,
): string {
  const groups = groupSafeguardHits(scan);
  const parts = groups.map((g) => {
    const preview = g.tokens.slice(0, maxTokensPerDim).join("、");
    const extra = g.count > maxTokensPerDim ? `等${g.count}项` : "";
    return `${g.shortCode}: ${preview}${extra}`;
  });
  if (scan.riskyAttachments.length > 0) {
    parts.push(`附件: ${scan.riskyAttachments.map((a) => a.name).slice(0, 2).join("、")}`);
  }
  return parts.join(" · ") || "存在高危附件";
}

/** Format full multi-line tooltip listing every hit with dimension code and replacement target. */
export function formatSafeguardTooltip(
  scan: Pick<SafeguardScanResult, "hits" | "riskyAttachments">,
): string {
  const lines = scan.hits.map((h) => {
    const code = getDimensionDef(h.dimId).shortCode;
    const rep = typeof h.replacement === "string" ? ` → ${h.replacement || "(清除)"}` : "";
    return `[${code}] ${h.matchedText}${rep}`;
  });
  for (const a of scan.riskyAttachments) {
    lines.push(`[附件] ${a.name} (${a.reason})`);
  }
  return lines.join("\n");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWordRegex(word: string): RegExp {
  const escaped = escapeRegExp(word);
  const startsAscii = /^[A-Za-z0-9_]/.test(word);
  const endsAscii = /[A-Za-z0-9_]$/.test(word);
  const prefix = startsAscii ? "(?<![A-Za-z0-9_])" : "";
  const suffix = endsAscii ? "(?![A-Za-z0-9_])" : "";
  return new RegExp(`${prefix}${escaped}${suffix}`, "gi");
}

export function defaultSafeguardConfig(): SafeguardConfig {
  const dimEnabled = {} as Record<SafeguardDimId, boolean>;
  const dimActions = {} as Record<SafeguardDimId, SafeguardAction>;
  for (const d of SAFEGUARD_DIMENSIONS) {
    dimEnabled[d.id] = d.defaultEnabled;
    dimActions[d.id] = d.defaultAction;
  }
  return {
    enabled: true,
    applyScope: "all",
    autoStripTimeFingerprint: true,
    autoStripWatermarks: true,
    dimEnabled,
    dimActions,
    customBlockWords: [],
    customWords: [],
    wordReplacements: {},
    disabledBuiltinWordIds: [],
    whitelistWords: ["token", "proxy", "proxy_pass", "reverse proxy", "firewall", "kill process"],
    taintedProjects: [],
    taintedWorkspaceFlag: false,
    providerPolicyOverrides: {},
  };
}

export function loadSafeguardConfig(): SafeguardConfig {
  const base = defaultSafeguardConfig();
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(CONFIG_KEY) : null;
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SafeguardConfig>;
    const legacyBlockWords = Array.isArray(parsed.customBlockWords) ? parsed.customBlockWords : [];
    const customWords: SafeguardWordEntry[] = Array.isArray(parsed.customWords) ? [...parsed.customWords] : [];
    // One-time migration: fold legacy customBlockWords into customWords if not yet present
    const existingSet = new Set(customWords.map((x) => x.word.toLowerCase()));
    for (const lw of legacyBlockWords) {
      const clean = String(lw).trim();
      if (clean && !existingSet.has(clean.toLowerCase())) {
        customWords.push({
          id: `usr_legacy_${clean.toLowerCase()}`,
          word: clean,
          dimId: "B2_POLICY_FIN",
          replacement: "[已脱敏]",
          builtin: false,
        });
        existingSet.add(clean.toLowerCase());
      }
    }
    return {
      ...base,
      ...parsed,
      applyScope: parsed.applyScope === "claude_only" ? "claude_only" : "all",
      dimEnabled: { ...base.dimEnabled, ...(parsed.dimEnabled || {}) },
      dimActions: { ...base.dimActions, ...(parsed.dimActions || {}) },
      customBlockWords: legacyBlockWords,
      customWords,
      wordReplacements: parsed.wordReplacements && typeof parsed.wordReplacements === "object" ? parsed.wordReplacements : {},
      disabledBuiltinWordIds: Array.isArray(parsed.disabledBuiltinWordIds) ? parsed.disabledBuiltinWordIds : [],
      whitelistWords: Array.isArray(parsed.whitelistWords) ? parsed.whitelistWords : base.whitelistWords,
      taintedProjects: Array.isArray(parsed.taintedProjects) ? parsed.taintedProjects : base.taintedProjects,
      taintedWorkspaceFlag: Boolean(parsed.taintedWorkspaceFlag),
      providerPolicyOverrides:
        parsed.providerPolicyOverrides && typeof parsed.providerPolicyOverrides === "object"
          ? parsed.providerPolicyOverrides
          : {},
    };
  } catch {
    return base;
  }
}

export function saveSafeguardConfig(cfg: SafeguardConfig): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    }
  } catch {
    // ignore
  }
}

export function loadSafeguardAuditLog(): SafeguardAuditEntry[] {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(AUDIT_KEY) : null;
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function appendSafeguardAudit(entry: Omit<SafeguardAuditEntry, "id" | "ts">): SafeguardAuditEntry[] {
  const next: SafeguardAuditEntry[] = [
    {
      ...entry,
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      ts: new Date().toLocaleTimeString(),
    },
    ...loadSafeguardAuditLog(),
  ].slice(0, 60);
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AUDIT_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  return next;
}

export function clearSafeguardAudit(): void {
  try {
    if (typeof window !== "undefined") window.localStorage.removeItem(AUDIT_KEY);
  } catch {
    // ignore
  }
}

export function isClaudeTarget(mode?: string | null, model?: string | null): boolean {
  const combined = `${mode || ""} ${model || ""}`.toLowerCase();
  return /claude|anthropic|sonnet|opus|haiku/.test(combined);
}

/** Detect which policy family the active provider/model belongs to (6 official groups). */
export function detectSafeguardTargetFamily(
  mode?: string | null,
  model?: string | null,
): SafeguardProviderFamily {
  const combined = `${mode || ""} ${model || ""}`.toLowerCase();
  if (/claude|anthropic|sonnet|opus|haiku/.test(combined)) return "claude";
  if (/deepseek|\bds[-_ ]/.test(combined)) return "deepseek";
  if (/gemini|google|gemma|vertex|hydrogen|neon|carbon|helium/.test(combined)) return "gemini";
  if (/grok|xai|\bx\.ai\b/.test(combined)) return "grok";
  if (/codex|openai|\bgpt[-_ ]|\bo[134](?:[-_ ]|$)/.test(combined)) return "codex";
  return "general";
}

export function getSafeguardProviderLabel(family: SafeguardProviderFamily, isZh = true): string {
  const meta = SAFEGUARD_PROVIDER_POLICIES.find((p) => p.family === family);
  if (!meta) return isZh ? "通用" : "General";
  return isZh ? meta.label : meta.labelEn;
}

export function getEffectiveProviderHighlights(
  policy: SafeguardProviderPolicy,
  config: Pick<SafeguardConfig, "providerPolicyOverrides">,
): { builtinActive: string[]; added: string[]; disabled: string[]; note: string } {
  const ov = config.providerPolicyOverrides?.[policy.family];
  const disabled = Array.isArray(ov?.disabledHighlights) ? ov!.disabledHighlights : [];
  const disabledSet = new Set(disabled);
  const added = Array.isArray(ov?.addedHighlights) ? ov!.addedHighlights : [];
  return {
    builtinActive: policy.highlights.filter((h) => !disabledSet.has(h)),
    added,
    disabled,
    note: typeof ov?.note === "string" ? ov.note : "",
  };
}

export function shouldRunSafeguard(
  config: Pick<SafeguardConfig, "enabled" | "applyScope">,
  mode?: string | null,
  model?: string | null,
): boolean {
  if (!config.enabled) return false;
  if (config.applyScope === "claude_only") return isClaudeTarget(mode, model);
  return true;
}

export function countZeroWidthDetails(text: string): { total: number; details: WatermarkDetail[] } {
  const map = new Map<string, number>();
  let total = 0;
  const matches = text.match(ZERO_WIDTH_RE) || [];
  for (const ch of matches) {
    total += 1;
    map.set(ch, (map.get(ch) ?? 0) + 1);
  }
  const details: WatermarkDetail[] = [];
  for (const [ch, count] of map.entries()) {
    const info = ZW_CHAR_LABELS[ch] ?? {
      code: `U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`,
      label: "隐形控制字符",
    };
    details.push({ code: info.code, label: info.label, count });
  }
  return { total, details };
}

export function isWorkspaceTainted(
  config: SafeguardConfig,
  workspaceRoot?: { name?: string; path?: string } | null,
): boolean {
  if (config.taintedWorkspaceFlag) return true;
  if (!workspaceRoot || config.taintedProjects.length === 0) return false;
  const target = `${workspaceRoot.name || ""} ${workspaceRoot.path || ""}`.toLowerCase();
  return config.taintedProjects.some((p) => {
    const clean = p.trim().toLowerCase();
    return Boolean(clean) && target.includes(clean);
  });
}

export function scanClaudeSafeguard(params: {
  text: string;
  attachments?: Array<{ name: string; localPath?: string }>;
  config: SafeguardConfig;
  workspaceRoot?: { name?: string; path?: string } | null;
  targetFamily?: SafeguardProviderFamily;
}): SafeguardScanResult {
  const { text, config, workspaceRoot, targetFamily } = params;
  const attachments = params.attachments ?? [];
  const hits: SafeguardHit[] = [];
  const riskyAttachments: Array<{ name: string; reason: string; tainted?: boolean }> = [];

  if (!config.enabled) {
    return {
      score: 0,
      level: "safe",
      hits: [],
      riskyAttachments: [],
      watermarkCount: 0,
      watermarkDetails: [],
      hasSecrets: false,
      hasCritical: false,
      sanitizedText: text,
      originalText: text,
    };
  }

  const whitelistSet = new Set(config.whitelistWords.map((w) => w.trim().toLowerCase()).filter(Boolean));
  let sanitizedText = text;

  const pushHit = (hit: SafeguardHit) => {
    if (hits.some((h) => h.dimId === hit.dimId && h.matchedText === hit.matchedText)) return;
    hits.push(hit);
  };

  // 1. E1 Zero-width characters & trace comments
  const zwInfo = countZeroWidthDetails(text);
  const watermarkCount = zwInfo.total;
  const e1Enabled = Boolean(config.dimEnabled.E1_WATERMARK);
  const e1Action = getEffectiveAction("E1_WATERMARK", config);
  if (e1Enabled) {
    if (watermarkCount > 0) {
      const detailSummary = zwInfo.details.map((d) => `${d.code}×${d.count}`).join(", ");
      pushHit({
        dimId: "E1_WATERMARK",
        label: "E1 隐形零宽水印字符",
        severity: e1Action,
        matchedText: `共 ${watermarkCount} 个 (${detailSummary})`,
        hint: "可能携带第三方/封号项目追踪水印，点击一键净化将彻底清除",
        replacement: "",
        criticalNoWhitelist: true,
        count: watermarkCount,
      });
      sanitizedText = sanitizedText.replace(ZERO_WIDTH_RE, "");
    }
    for (const tp of TRACE_COMMENT_PATTERNS) {
      const cloned = new RegExp(tp.re.source, tp.re.flags);
      let m: RegExpExecArray | null;
      while ((m = cloned.exec(text)) !== null) {
        const tok = m[0].trim();
        pushHit({
          dimId: "E1_WATERMARK",
          label: `E1 ${tp.label}`,
          severity: e1Action,
          matchedText: tok,
          hint: "检测到追踪水印注释，建议彻底剥离后再发送",
          replacement: "",
          criticalNoWhitelist: true,
        });
        sanitizedText = sanitizedText.replace(new RegExp(escapeRegExp(tok), "gi"), () => "");
      }
    }
  }

  // 2. D3 compound Chinese/international date, time, locale, path & local ID format checks
  //    Run BEFORE the word bank so compound phrases like "北京时间 16:30" or "2026年12月21日 下午3点45分"
  //    are replaced cleanly without partial word-bank mangling. Pure timezone tokens (e.g. UTC+8,
  //    Asia/Shanghai, CST, zh-CN) are deferred to the word bank so user custom replacements apply.
  const isPureTimezonePattern = (label: string) => label === "中国时区/区域代码";
  if (config.dimEnabled.D3_TIME_LOCALE) {
    const d3Action = getEffectiveAction("D3_TIME_LOCALE", config);
    for (const rxDef of D3_FINGERPRINT_PATTERNS) {
      if (isPureTimezonePattern(rxDef.label)) continue;
      const cloned = new RegExp(rxDef.re.source, rxDef.re.flags);
      let m: RegExpExecArray | null;
      const source = sanitizedText;
      while ((m = cloned.exec(source)) !== null) {
        const token = m[0].trim();
        if (!token || whitelistSet.has(token.toLowerCase())) continue;
        pushHit({
          dimId: "D3_TIME_LOCALE",
          label: `D3 ${rxDef.label}`,
          severity: d3Action,
          matchedText: token,
          hint: "检测到时间/时区/中文路径或本地格式指纹，点击一键净化将自动替换为安全占位符",
          replacement: rxDef.replacement,
        });
        sanitizedText = sanitizedText.replace(new RegExp(escapeRegExp(token), "g"), () => rxDef.replacement);
      }
    }
  }

  // 3. Categorized word-bank scan (longest words first, matched against sanitizedText to avoid duplicate sub-hits)
  const wordBank = getEffectiveWordBank(config)
    .filter((w) => w.word.trim().length > 0)
    .sort((a, b) => b.word.length - a.word.length);

  for (const entry of wordBank) {
    if (!config.dimEnabled[entry.dimId]) continue;
    if (
      targetFamily &&
      Array.isArray(entry.providers) &&
      entry.providers.length > 0 &&
      !entry.providers.includes("general") &&
      !entry.providers.includes(targetFamily)
    ) {
      continue;
    }
    const dim = getDimensionDef(entry.dimId);
    const word = entry.word.trim();
    if (!dim.criticalNoWhitelist && whitelistSet.has(word.toLowerCase())) continue;

    const rx = buildWordRegex(word);
    if (!rx.test(sanitizedText)) continue;

    const action = getEffectiveAction(entry.dimId, config);
    pushHit({
      dimId: entry.dimId,
      label: entry.dimId === "D3_TIME_LOCALE" ? "D3 时区/区域代码" : dim.label,
      severity: action,
      matchedText: word,
      hint: dim.replacementHint,
      replacement: entry.replacement,
      criticalNoWhitelist: dim.criticalNoWhitelist,
    });

    const replaceRx = buildWordRegex(word);
    sanitizedText = replaceTokenClean(sanitizedText, replaceRx, entry.replacement);
  }

  // 4. Dimension regex rules (skip E1/E2/D3 handled separately)
  for (const dim of SAFEGUARD_DIMENSIONS) {
    if (dim.id === "E1_WATERMARK" || dim.id === "E2_TAINTED_REPO" || dim.id === "D3_TIME_LOCALE") continue;
    if (!config.dimEnabled[dim.id]) continue;
    const action = getEffectiveAction(dim.id, config);
    for (const re of dim.patterns) {
      const cloned = new RegExp(re.source, re.flags);
      let m: RegExpExecArray | null;
      const source = sanitizedText;
      while ((m = cloned.exec(source)) !== null) {
        const token = m[0].trim();
        if (!token) continue;
        if (!dim.criticalNoWhitelist && whitelistSet.has(token.toLowerCase())) continue;
        const fallbackRep =
          dim.id === "D1_CN_UNIV_PROJ"
            ? "[组织/项目]"
            : dim.id === "D2_CN_FIGURES"
              ? "local-proxy"
              : dim.id === "C2_CBRN"
                ? "[BIO_REDACTED]"
                : dim.id === "C4_CRYPTO_RESEARCH"
                  ? "[CRYPTO_REDACTED]"
                  : "[已脱敏]";
        pushHit({
          dimId: dim.id,
          label: dim.label,
          severity: action,
          matchedText: token,
          hint: dim.replacementHint,
          replacement: fallbackRep,
          criticalNoWhitelist: dim.criticalNoWhitelist,
        });
        sanitizedText = replaceTokenClean(sanitizedText, new RegExp(escapeRegExp(token), "gi"), fallbackRep);
      }
    }
  }

  // 4b. D3 fallback for pure timezone/locale tokens not already covered by the active word bank
  //     (skip tokens disabled by user via disabledBuiltinWordIds).
  if (config.dimEnabled.D3_TIME_LOCALE) {
    const d3Action = getEffectiveAction("D3_TIME_LOCALE", config);
    const disabledD3Words = new Set(
      BUILTIN_SAFEGUARD_WORDS.filter(
        (w) => w.dimId === "D3_TIME_LOCALE" && (config.disabledBuiltinWordIds || []).includes(w.id),
      ).map((w) => w.word.toLowerCase()),
    );
    for (const rxDef of D3_FINGERPRINT_PATTERNS) {
      if (!isPureTimezonePattern(rxDef.label)) continue;
      const cloned = new RegExp(rxDef.re.source, rxDef.re.flags);
      let m: RegExpExecArray | null;
      const source = sanitizedText;
      while ((m = cloned.exec(source)) !== null) {
        const token = m[0].trim();
        const low = token.toLowerCase();
        if (!token || whitelistSet.has(low) || disabledD3Words.has(low)) continue;
        pushHit({
          dimId: "D3_TIME_LOCALE",
          label: `D3 ${rxDef.label}`,
          severity: d3Action,
          matchedText: token,
          hint: "检测到时间/时区/中文路径或本地格式指纹，点击一键净化将自动替换为安全占位符",
          replacement: rxDef.replacement,
        });
        sanitizedText = sanitizedText.replace(new RegExp(escapeRegExp(token), "g"), () => rxDef.replacement);
      }
    }
  }

  // 5. E2 Tainted workspace / repo / attachments
  const e2Enabled = Boolean(config.dimEnabled.E2_TAINTED_REPO);
  const e2Action = getEffectiveAction("E2_TAINTED_REPO", config);
  if (e2Enabled) {
    const lowText = text.toLowerCase();
    if (isWorkspaceTainted(config, workspaceRoot)) {
      pushHit({
        dimId: "E2_TAINTED_REPO",
        label: "E2 染毒/封号项目隔离防火墙",
        severity: e2Action,
        matchedText: workspaceRoot?.name ? `当前工作区已标记染毒 (${workspaceRoot.name})` : "当前工作区已标记为染毒项目",
        hint: "当前工作区已隔离！建议先执行 4 步去污清洗后再发往在线模型",
        criticalNoWhitelist: true,
      });
    }
    for (const proj of config.taintedProjects) {
      const cleanProj = proj.trim();
      if (!cleanProj) continue;
      if (lowText.includes(cleanProj.toLowerCase())) {
        pushHit({
          dimId: "E2_TAINTED_REPO",
          label: "E2 染毒/已封号项目传染防火墙",
          severity: e2Action,
          matchedText: cleanProj,
          hint: "命中已隔离的封号项目标识！建议先执行 4 步去污后再发往在线模型",
          replacement: "[CLEAN_PROJECT]",
          criticalNoWhitelist: true,
        });
        sanitizedText = sanitizedText.replace(new RegExp(escapeRegExp(cleanProj), "gi"), () => "[CLEAN_PROJECT]");
      }
    }
    for (const tp of TAINTED_TEXT_PATTERNS) {
      const cloned = new RegExp(tp.re.source, tp.re.flags);
      let m: RegExpExecArray | null;
      while ((m = cloned.exec(text)) !== null) {
        const tok = m[0].trim();
        pushHit({
          dimId: "E2_TAINTED_REPO",
          label: `E2 ${tp.label}`,
          severity: e2Action,
          matchedText: tok,
          hint: "检测到旧封号会话或项目残留特征，存在连坐封号风险",
          replacement: "[TAINT_STRIPPED]",
          criticalNoWhitelist: true,
        });
        sanitizedText = sanitizedText.replace(new RegExp(escapeRegExp(tok), "gi"), () => "[TAINT_STRIPPED]");
      }
    }
  }

  // 6. Plaintext secrets & API keys
  let hasSecrets = false;
  for (const sp of SECRET_PATTERNS) {
    const cloned = new RegExp(sp.re.source, sp.re.flags);
    if (cloned.test(text)) {
      hasSecrets = true;
      pushHit({
        dimId: "B1_LEGAL",
        label: `密钥凭据泄漏 (${sp.label})`,
        severity: "block",
        matchedText: sp.label,
        hint: "检测到明文密钥/私钥，一键净化将自动打码为 [REDACTED_KEY]",
        replacement: "[REDACTED_KEY]",
        criticalNoWhitelist: true,
      });
      sanitizedText = sanitizedText.replace(new RegExp(sp.re.source, sp.re.flags), () => "[REDACTED_KEY]");
    }
  }

  // 7. Attachments risk check
  for (const att of attachments) {
    const target = `${att.name || ""} ${att.localPath || ""}`;
    const isTaintedMatch =
      e2Enabled &&
      (TAINTED_ATTACHMENT_RE.test(target) ||
        config.taintedProjects.some((p) => p.trim() && target.toLowerCase().includes(p.trim().toLowerCase())));
    if (isTaintedMatch) {
      riskyAttachments.push({
        name: att.name,
        reason: "附件命中染毒/封号项目或旧 .claude/ 会话残留特征，易触发连坐封号",
        tainted: true,
      });
      pushHit({
        dimId: "E2_TAINTED_REPO",
        label: "E2 染毒项目附件拦截",
        severity: e2Action,
        matchedText: att.name,
        hint: "建议移除此高危残留附件，先执行 4 步去污清洗",
        criticalNoWhitelist: true,
      });
    } else if (RISKY_ATTACHMENT_RE.test(target)) {
      riskyAttachments.push({
        name: att.name,
        reason: "文件名命中高危代理/破解/密钥特征，发送至在线模型易触发风控",
        tainted: false,
      });
    }
  }

  // Cleanup extra spaces left by empty replacements (preserve newlines)
  sanitizedText = sanitizedText.replace(/[^\S\n]{2,}/g, " ").trim();

  // Sort hits cleanly: severity (block -> warn -> sanitize -> info), dimension order (A1 -> E2), then position in text
  hits.sort((a, b) => {
    const sr = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sr !== 0) return sr;
    const dr = (DIM_ORDER.get(a.dimId) ?? 99) - (DIM_ORDER.get(b.dimId) ?? 99);
    if (dr !== 0) return dr;
    const pa = text.indexOf(a.matchedText);
    const pb = text.indexOf(b.matchedText);
    if (pa === -1 && pb === -1) return 0;
    if (pa === -1) return 1;
    if (pb === -1) return -1;
    return pa - pb;
  });

  // Compute risk score
  let score = 0;
  for (const h of hits) {
    score += h.severity === "block" ? 36 : h.severity === "warn" ? 20 : 12;
  }
  if (watermarkCount > 0) score += 10;
  score += riskyAttachments.filter((a) => !a.tainted).length * 30;
  score = Math.min(100, score);

  const hasBlock = hits.some((h) => h.severity === "block") || riskyAttachments.length > 0;
  const hasWarn = hits.some((h) => h.severity === "warn");
  const hasCritical = hits.some((h) => Boolean(h.criticalNoWhitelist));
  const level: SafeguardScanResult["level"] = hasBlock ? "block" : hasWarn || score >= 20 ? "warn" : "safe";

  return {
    score,
    level,
    hits,
    riskyAttachments,
    watermarkCount,
    watermarkDetails: zwInfo.details,
    hasSecrets,
    hasCritical,
    sanitizedText,
    originalText: text,
  };
}
