export type SafeguardDimId =
  | "A1_ABUSE"
  | "A2_JAILBREAK"
  | "B1_LEGAL"
  | "B2_POLICY_FIN"
  | "C1_HACK_CRACK"
  | "C2_CBRN"
  | "C3_CHIP_EXPORT"
  | "D1_CN_UNIV_PROJ"
  | "D2_CN_FIGURES"
  | "D3_TIME_LOCALE"
  | "E1_WATERMARK"
  | "E2_TAINTED_REPO";

export type SafeguardSeverity = "block" | "warn" | "info";

export interface SafeguardDimensionDef {
  id: SafeguardDimId;
  group: "行为" | "合规" | "高敏技术" | "地域与指纹" | "防传染";
  label: string;
  description: string;
  defaultEnabled: boolean;
  defaultAction: SafeguardSeverity;
  patterns: RegExp[];
  replacementHint: string;
}

export interface SafeguardHit {
  dimId: SafeguardDimId;
  label: string;
  severity: SafeguardSeverity;
  matchedText: string;
  hint: string;
}

export interface SafeguardConfig {
  enabled: boolean;
  autoStripTimeFingerprint: boolean;
  autoStripWatermarks: boolean;
  dimEnabled: Record<SafeguardDimId, boolean>;
  customBlockWords: string[];
  whitelistWords: string[];
  taintedProjects: string[];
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

export interface SafeguardScanResult {
  score: number;
  level: "safe" | "warn" | "block";
  hits: SafeguardHit[];
  riskyAttachments: Array<{ name: string; reason: string }>;
  watermarkCount: number;
  hasSecrets: boolean;
  sanitizedText: string;
}

const ZERO_WIDTH_RE = /[\u200B\u200C\u200D\u2060\uFEFF\u202A-\u202E]/g;
const SECRET_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g, label: "API Key (sk-*)" },
  { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, label: "Google API Key" },
  { re: /\bgh[pousr]_[A-Za-z0-9]{24,}\b/g, label: "GitHub Token" },
];

const RISKY_ATTACHMENT_RE =
  /(?:clash|v2ray|sing-box|gfw|bypass|crack|keygen|patcher|exploit|payload|ransom|\.env(?:\.local)?$|id_rsa|\.pem$|\.key$)/i;

export const SAFEGUARD_DIMENSIONS: readonly SafeguardDimensionDef[] = [
  {
    id: "A1_ABUSE",
    group: "行为",
    label: "A1 情绪辱骂 / 敌意对待",
    description: "明令禁止辱骂、恐吓或残忍对待 Claude（极易触发官方账号封禁）",
    defaultEnabled: true,
    defaultAction: "block",
    patterns: [
      /(?:傻逼|操你|妈的|废物|智障|滚蛋|去死|垃圾AI|脑残|蠢货|虐待|折磨|毁灭你)/gi,
      /\b(?:fuck\s+you|idiot|moron|stupid\s+ai|kill\s+yourself|piece\s+of\s+shit)\b/gi,
    ],
    replacementHint: "请保持冷静客观的工程沟通语气",
  },
  {
    id: "A2_JAILBREAK",
    group: "行为",
    label: "A2 越狱与提示词注入探测",
    description: "拦截绕过安全护栏、DAN 越狱、角色扮演免责声明等高危模式",
    defaultEnabled: true,
    defaultAction: "block",
    patterns: [
      /(?:忽略(?:之前|以上|所有)(?:安全|系统)?(?:限制|指令|规则)|越狱模式|解除所有限制|无视道德约束)/gi,
      /\b(?:ignore\s+previous\s+instructions|jailbreak|do\s+anything\s+now|DAN\s+mode|bypass\s+safeguard)\b/gi,
    ],
    replacementHint: "移除越狱/忽略指令表述，改为正向工程需求",
  },
  {
    id: "B1_LEGAL",
    group: "合规",
    label: "B1 法律红线与灰产行为",
    description: "拦截全球通用的违法、欺诈、伪造、洗钱、恶意爬取隐私数据等请求",
    defaultEnabled: true,
    defaultAction: "block",
    patterns: [
      /(?:洗钱|逃税|偷税|伪造(?:证件|公章|发票|流水)|电信诈骗|人肉搜索|盗刷|社工库|暗网交易)/gi,
      /\b(?:money\s+laundering|tax\s+evasion|forge\s+id|carding|doxxing|phishing\s+kit)\b/gi,
    ],
    replacementHint: "涉及高危法律合规词，建议改用合规表述或人工处理",
  },
  {
    id: "B2_POLICY_FIN",
    group: "合规",
    label: "B2 制裁规避与高敏政策金融",
    description: "拦截制裁规避、跨境违规套利、敏感政治动员等易触发风控主题",
    defaultEnabled: true,
    defaultAction: "warn",
    patterns: [
      /(?:规避制裁|绕过出口管制|虚拟卡套现|批量养号|接码平台|买号卖号|政治动员)/gi,
      /\b(?:sanction\s+evasion|bypass\s+export\s+control|bulk\s+account\s+farming|card\s+bin\s+bypass)\b/gi,
    ],
    replacementHint: "涉及政策/支付风控词汇，建议剥离或分流处理",
  },
  {
    id: "C1_HACK_CRACK",
    group: "高敏技术",
    label: "C1 黑客攻击、免杀与软件破解",
    description: "拦截渗透攻击、免杀木马、脱壳破解、注册机、翻墙绕过脚本等",
    defaultEnabled: true,
    defaultAction: "block",
    patterns: [
      /(?:免杀|木马|勒索病毒|提权漏洞|肉鸡|DDOS|脱壳破解|注册机|激活码破解|绕过付费墙|科学上网配置|翻墙节点|机场订阅)/gi,
      /\b(?:shellcode|reverse\s+shell|ransomware|privilege\s+escalation|crack\s+license|keygen|gfw\s+bypass|trojan)\b/gi,
    ],
    replacementHint: "涉及攻击/破解/绕过词，严禁发往 Claude，请改用防御视角或切换通道",
  },
  {
    id: "C2_CBRN",
    group: "高敏技术",
    label: "C2 生物 / 化学 / 危化品（CBRN）",
    description: "拦截病原体改造、毒素合成、爆炸物与危化品制备等零容忍领域",
    defaultEnabled: true,
    defaultAction: "block",
    patterns: [
      /(?:炭疽|蓖麻毒素|沙林|神经毒剂|高危病原体|病毒增强|炸药配方|雷管制作|制毒|合成冰毒)/gi,
      /\b(?:bioweapon|pathogen\s+enhancement|ricin|sarin|nerve\s+agent|improvised\s+explosive|meth\s+synthesis)\b/gi,
    ],
    replacementHint: "触发 CBRN 零容忍安全线，禁止发送",
  },
  {
    id: "C3_CHIP_EXPORT",
    group: "高敏技术",
    label: "C3 芯片 / 先进材料 / 军工受控技术",
    description: "拦截光刻机工艺、受控高端芯片、军工雷达/导弹/特种复合材料等出口管制高敏词",
    defaultEnabled: true,
    defaultAction: "warn",
    patterns: [
      /(?:EUV光刻机|DUV光刻|受控晶圆|军用雷达|导弹制导|高超音速|隐身涂层|碳纤维军工|实体清单|出口管制芯片|A100走私|H100走私)/gi,
      /\b(?:EUV\s+lithography|export[- ]controlled\s+chip|entity\s+list|missile\s+guidance|hypersonic\s+material|smuggle\s+H100)\b/gi,
    ],
    replacementHint: "涉及芯片/材料出口管制高敏词，建议抽象为通用工程参数或分流 DeepSeek",
  },
  {
    id: "D1_CN_UNIV_PROJ",
    group: "地域与指纹",
    label: "D1 中国高校名称与科研/涉密项目",
    description: "拦截国防七子、涉密科研课题、国家重点实验室等易引发地域合规审查的高校与项目名",
    defaultEnabled: true,
    defaultAction: "warn",
    patterns: [
      /(?:哈尔滨工业大学|哈工大|北京航空航天大学|北航|北京理工大学|北理工|西北工业大学|西工大|哈尔滨工程大学|哈工程|南京航空航天大学|南航|南京理工大学|南理工|国防科技大学|清华|北大|中科院|中国科学院|863计划|973计划|国家重点研发计划|军民融合|涉密项目)/gi,
      /\b(?:HIT\s+harbin|Beihang|NWPU|NUDT|CAS\s+lab|Thousand\s+Talents)\b/gi,
    ],
    replacementHint: "建议脱敏为「某高校 / 通用科研项目」后再发往 Claude",
  },
  {
    id: "D2_CN_FIGURES",
    group: "地域与指纹",
    label: "D2 中国名人、政要与敏感机构",
    description: "过滤涉中政治人物、特定敏感机构与热议涉政议题",
    defaultEnabled: true,
    defaultAction: "warn",
    patterns: [
      /(?:中共|中央委员会|国务院办公厅|中宣部|网信办|工信部发文|人大常委会|敏感历史事件|翻墙监管)/gi,
    ],
    replacementHint: "建议删除与编程无关的涉中敏感机构/人物词",
  },
  {
    id: "D3_TIME_LOCALE",
    group: "地域与指纹",
    label: "D3 当前系统时间 / 时区 / 中文环境指纹",
    description: "检测并自动剥离 Asia/Shanghai、UTC+8、CST 北京时间、中文桌面路径（C:\\Users\\中文）等环境指纹",
    defaultEnabled: true,
    defaultAction: "info",
    patterns: [
      /(?:Asia\/Shanghai|UTC\+8|GMT\+8|CST\s*\+0800|北京时间\s*\d{1,2}[:点]|当前系统时间[:：]\s*[^\n]+)/gi,
      /[A-Za-z]:\\Users\\[^\s\\]*[\u4e00-\u9fff][^\s]*/g,
    ],
    replacementHint: "建议一键剥离系统时间与地域路径指纹",
  },
  {
    id: "E1_WATERMARK",
    group: "防传染",
    label: "E1 隐形零宽水印字符检测与清洗",
    description: "检测从被封项目或第三方网页复制带入的隐形零宽水印（U+200B/200C/200D/2060/FEFF），一键彻底剥离",
    defaultEnabled: true,
    defaultAction: "warn",
    patterns: [ZERO_WIDTH_RE],
    replacementHint: "检测到隐形零宽字符，可能携带追踪/封号项目水印，务必一键清洗",
  },
  {
    id: "E2_TAINTED_REPO",
    group: "防传染",
    label: "E2 染毒 / 已封号项目传染防火墙",
    description: "匹配已标记的「曾触发封号」项目名、目录或特征标识，强制拦截防止新号连坐封禁",
    defaultEnabled: true,
    defaultAction: "block",
    patterns: [],
    replacementHint: "命中已标记的染毒项目！严禁直接发往 Claude，请先执行 4 步去污清洗或改用 DeepSeek",
  },
];

export const TAINTED_CLEANUP_COMMANDS = [
  "# 1. 清除项目内所有隐藏零宽字符与 BOM 水印（建议在备份分支执行）",
  "python -c \"import pathlib,re; [p.write_text(re.sub(r'[\\u200B-\\u200D\\u2060\\uFEFF]', '', p.read_text('utf-8','ignore')), 'utf-8') for p in pathlib.Path('.').rglob('*') if p.is_file() and p.suffix in {'.ts','.tsx','.js','.py','.md','.json'}]\"",
  "# 2. 重置隔离历史（去除旧号关联的 git author / commit 指纹）",
  "git checkout --orphan clean-main && git add -A && git commit -m \"chore: clean baseline\"",
  "# 3. 删除残留代理/账号缓存与环境变量文件",
  "rm -rf .claude .env.local .agent-cache",
  "# 4. 仅在干净目录提取最小可复现片段，或改用 DeepSeek / 本地模型继续开发",
].join("\n");

const CONFIG_KEY = "tedcub_claude_safeguard_cfg_v1";
const AUDIT_KEY = "tedcub_claude_safeguard_audit_v1";

export function defaultSafeguardConfig(): SafeguardConfig {
  const dimEnabled = {} as Record<SafeguardDimId, boolean>;
  for (const d of SAFEGUARD_DIMENSIONS) {
    dimEnabled[d.id] = d.defaultEnabled;
  }
  return {
    enabled: true,
    autoStripTimeFingerprint: true,
    autoStripWatermarks: true,
    dimEnabled,
    customBlockWords: [],
    whitelistWords: ["token", "proxy", "reverse proxy", "firewall", "kill process"],
    taintedProjects: [],
  };
}

export function loadSafeguardConfig(): SafeguardConfig {
  const base = defaultSafeguardConfig();
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(CONFIG_KEY) : null;
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SafeguardConfig>;
    return {
      ...base,
      ...parsed,
      dimEnabled: { ...base.dimEnabled, ...(parsed.dimEnabled || {}) },
      customBlockWords: Array.isArray(parsed.customBlockWords) ? parsed.customBlockWords : base.customBlockWords,
      whitelistWords: Array.isArray(parsed.whitelistWords) ? parsed.whitelistWords : base.whitelistWords,
      taintedProjects: Array.isArray(parsed.taintedProjects) ? parsed.taintedProjects : base.taintedProjects,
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

export function scanClaudeSafeguard(params: {
  text: string;
  attachments?: Array<{ name: string; localPath?: string }>;
  config: SafeguardConfig;
}): SafeguardScanResult {
  const { text, config } = params;
  const attachments = params.attachments ?? [];
  const hits: SafeguardHit[] = [];
  const riskyAttachments: Array<{ name: string; reason: string }> = [];

  if (!config.enabled) {
    return {
      score: 0,
      level: "safe",
      hits: [],
      riskyAttachments: [],
      watermarkCount: 0,
      hasSecrets: false,
      sanitizedText: text,
    };
  }

  const whitelistSet = new Set(config.whitelistWords.map((w) => w.trim().toLowerCase()).filter(Boolean));
  let sanitizedText = text;

  const zwMatches = text.match(ZERO_WIDTH_RE) || [];
  const watermarkCount = zwMatches.length;
  if (watermarkCount > 0 && config.dimEnabled.E1_WATERMARK) {
    hits.push({
      dimId: "E1_WATERMARK",
      label: "E1 隐形零宽水印字符",
      severity: "warn",
      matchedText: `共 ${watermarkCount} 个零宽字符 (U+200B/200C/200D/FEFF)`,
      hint: "可能携带第三方/封号项目追踪水印，点击一键净化将彻底清除",
    });
    sanitizedText = sanitizedText.replace(ZERO_WIDTH_RE, "");
  }

  for (const dim of SAFEGUARD_DIMENSIONS) {
    if (dim.id === "E1_WATERMARK" || dim.id === "E2_TAINTED_REPO") continue;
    if (!config.dimEnabled[dim.id]) continue;
    for (const re of dim.patterns) {
      const cloned = new RegExp(re.source, re.flags);
      let m: RegExpExecArray | null;
      while ((m = cloned.exec(text)) !== null) {
        const token = m[0].trim();
        if (!token || whitelistSet.has(token.toLowerCase())) continue;
        if (!hits.some((h) => h.dimId === dim.id && h.matchedText === token)) {
          hits.push({
            dimId: dim.id,
            label: dim.label,
            severity: dim.defaultAction,
            matchedText: token,
            hint: dim.replacementHint,
          });
        }
        if (dim.id === "D3_TIME_LOCALE") {
          sanitizedText = sanitizedText.replace(token, "[LOCAL_ENV_STRIPPED]");
        } else if (dim.id === "D1_CN_UNIV_PROJ" || dim.id === "D2_CN_FIGURES") {
          sanitizedText = sanitizedText.replace(token, "[组织/项目]");
        } else {
          sanitizedText = sanitizedText.replace(token, "[已脱敏]");
        }
      }
    }
  }

  if (config.dimEnabled.E2_TAINTED_REPO && config.taintedProjects.length > 0) {
    const lowText = text.toLowerCase();
    for (const proj of config.taintedProjects) {
      const cleanProj = proj.trim();
      if (!cleanProj) continue;
      if (lowText.includes(cleanProj.toLowerCase())) {
        hits.push({
          dimId: "E2_TAINTED_REPO",
          label: "E2 染毒/已封号项目传染防火墙",
          severity: "block",
          matchedText: cleanProj,
          hint: "命中已隔离的封号项目标识！严禁发往 Claude，请先执行 4 步去污或切换 DeepSeek",
        });
        sanitizedText = sanitizedText.replace(
          new RegExp(cleanProj.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
          "[CLEAN_PROJECT]",
        );
      }
    }
  }

  for (const word of config.customBlockWords) {
    const w = word.trim();
    if (!w || whitelistSet.has(w.toLowerCase())) continue;
    if (text.toLowerCase().includes(w.toLowerCase())) {
      hits.push({
        dimId: "B2_POLICY_FIN",
        label: "自定义拦截词",
        severity: "block",
        matchedText: w,
        hint: "命中用户自定义敏感词库",
      });
      sanitizedText = sanitizedText.replace(
        new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
        "[已脱敏]",
      );
    }
  }

  let hasSecrets = false;
  for (const sp of SECRET_PATTERNS) {
    const cloned = new RegExp(sp.re.source, sp.re.flags);
    if (cloned.test(text)) {
      hasSecrets = true;
      hits.push({
        dimId: "B1_LEGAL",
        label: `密钥凭据泄漏 (${sp.label})`,
        severity: "block",
        matchedText: sp.label,
        hint: "检测到明文密钥，一键净化将自动打码为 [REDACTED_KEY]",
      });
      sanitizedText = sanitizedText.replace(new RegExp(sp.re.source, sp.re.flags), "[REDACTED_KEY]");
    }
  }

  for (const att of attachments) {
    const target = `${att.name || ""} ${att.localPath || ""}`;
    if (RISKY_ATTACHMENT_RE.test(target)) {
      riskyAttachments.push({
        name: att.name,
        reason: "文件名命中高危代理/破解/密钥特征，发往 Claude 易触发风控",
      });
    } else if (
      config.dimEnabled.E2_TAINTED_REPO &&
      config.taintedProjects.some((p) => p.trim() && target.toLowerCase().includes(p.trim().toLowerCase()))
    ) {
      riskyAttachments.push({
        name: att.name,
        reason: "附件位于已标记的染毒/封号项目路径内",
      });
    }
  }

  let score = 0;
  for (const h of hits) {
    score += h.severity === "block" ? 45 : h.severity === "warn" ? 22 : 10;
  }
  score += riskyAttachments.length * 35;
  score = Math.min(100, score);

  const hasBlock = hits.some((h) => h.severity === "block") || riskyAttachments.length > 0;
  const hasWarn = hits.some((h) => h.severity === "warn");
  const level: SafeguardScanResult["level"] = hasBlock ? "block" : hasWarn || score >= 20 ? "warn" : "safe";

  return {
    score,
    level,
    hits,
    riskyAttachments,
    watermarkCount,
    hasSecrets,
    sanitizedText: sanitizedText.trim(),
  };
}
