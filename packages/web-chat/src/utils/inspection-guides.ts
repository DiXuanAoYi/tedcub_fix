export type GuideTone = "ok" | "warn" | "bad" | "info";

export interface GuideFlowStep {
  title: string;
  titleEn: string;
  detail: string;
  detailEn: string;
}

export interface GuidePathItem {
  id: string;
  tabLabel: string;
  tabLabelEn: string;
  title: string;
  titleEn: string;
  badge: string;
  badgeEn: string;
  tone: GuideTone;
  summary: string;
  summaryEn: string;
  steps: GuideFlowStep[];
  tips: string[];
  tipsEn: string[];
  appliesTo?: string;
  appliesToEn?: string;
}

export interface GuideConceptItem {
  term: string;
  termEn: string;
  desc: string;
  descEn: string;
}

export interface GuideCardTierItem {
  tier: string;
  tierEn: string;
  examples: string;
  examplesEn: string;
  passRate: string;
  passRateEn: string;
  note: string;
  noteEn: string;
}

export interface GuideChecklistItem {
  id: string;
  weight: number;
  label: string;
  labelEn: string;
  defaultChecked?: boolean;
}

export interface NetworkCompareRow {
  provider: string;
  ipStability: string;
  ipStabilityEn: string;
  sseQuality: string;
  sseQualityEn: string;
  devboxFit: string;
  devboxFitEn: string;
  difficulty: string;
  difficultyEn: string;
  note: string;
  noteEn: string;
}

export interface NetworkSnippetItem {
  id: string;
  title: string;
  titleEn: string;
  desc: string;
  descEn: string;
  code: string;
}

export const PAYMENT_CORE_CONCEPTS: GuideConceptItem[] = [
  {
    term: "卡组织",
    termEn: "Card Network",
    desc: "Visa（4 开头）、Mastercard（5 开头）、AMEX 负责国际清算；AI 厂商不收纯 62 银联单标卡。",
    descEn: "Visa (4), Mastercard (5), and AMEX clear overseas charges. UnionPay-only (62) cards are rejected.",
  },
  {
    term: "卡 BIN",
    termEn: "Card BIN",
    desc: "卡号前 6–8 位，直接暴露发卡组织、银行名称与登记国家（如大陆 BIN / 港卡 BIN / 美卡 BIN）。",
    descEn: "First 6–8 digits identify the network, issuer bank, and registered issuing country.",
  },
  {
    term: "发卡国家",
    termEn: "Issuer Country",
    desc: "Claude / ChatGPT 支持列表不含中国大陆与香港；商户网关会直接比对发卡国与地区。",
    descEn: "Mainland China and Hong Kong are outside supported regions; gateways check issuer country directly.",
  },
  {
    term: "账单地址",
    termEn: "Billing Address",
    desc: "与发卡国不是一回事：美区 Apple ID / Google Play 资料建议填免税州（OR / DE / MT / NH）；官网买电子礼品卡填中国真实拼音地址更稳。",
    descEn: "Separate from issuer country: use a US tax-free state (OR/DE/MT/NH) in store profiles, and your real China address on Apple's retail checkout for e-gift cards.",
  },
  {
    term: "DPAN 设备卡号",
    termEn: "DPAN Token",
    desc: "绑进 Apple Pay / Google Pay 会生成替代卡号防盗刷，但清算目录仍映射原始 BIN 与发卡国，藏不住地区。",
    descEn: "Wallet tokenization replaces the raw card number for security, but processors still resolve the original issuer country and BIN.",
  },
];

export const PAYMENT_PATHS: GuidePathItem[] = [
  {
    id: "google_play",
    tabLabel: "安卓 Google Play",
    tabLabelEn: "Google Play",
    title: "路径 1 · 安卓 Google Play 内购",
    titleEn: "Path 1 · Android Google Play IAP",
    badge: "安卓可行",
    badgeEn: "Android OK",
    tone: "ok",
    summary: "Google 作为 MoR（记录商家）完成代收，不把国内卡信息透传给 AI 厂商，是大陆 Visa/万事达卡步数最少的官方路径。",
    summaryEn: "Google acts as Merchant of Record (MoR) and shields your card BIN from the AI vendor. Lowest-friction official option for mainland Visa/Mastercard.",
    appliesTo: "Claude / ChatGPT / Gemini 安卓官方 App",
    appliesToEn: "Claude / ChatGPT / Gemini Android Apps",
    steps: [
      {
        title: "国内 Visa / 万事达卡",
        titleEn: "Mainland Visa / MC",
        detail: "开通境外线上无卡消费",
        detailEn: "Enable overseas online pay",
      },
      {
        title: "Google Play 付款资料",
        titleEn: "Play Billing Profile",
        detail: "美区免税州或日区均可绑定",
        detailEn: "US tax-free state or JP",
      },
      {
        title: "Google (MoR) 结算",
        titleEn: "Google (MoR)",
        detail: "应用内购账单代收，隔绝卡号",
        detailEn: "IAP bill hides card BIN",
      },
      {
        title: "AI 厂商收到订阅回执",
        titleEn: "Subscription Active",
        detail: "商户显示 GOOGLE *Claude，订阅生效",
        detailEn: "No CN BIN exposed, live",
      },
    ],
    tips: [
      "直接在安卓手机 Google Play App 内操作（头像 → 付款和订阅 → 付款方式），避免混淆网页端的 play / myaccount / pay.google.com。",
      "优先建美国免税州资料（如 Oregon、Delaware），月续费免州消费税；确定地区后别短时间频繁切换国家，防止触发地址审核。",
      "仅适用 App 内购会员订阅；API 充值和 Cursor 等纯网页收银台不走此通道。",
    ],
    tipsEn: [
      "Add the card inside the Android Google Play app (Avatar → Payments & subscriptions → Payment methods) to avoid web portal confusion.",
      "Prefer a US tax-free state (Oregon, Delaware) to avoid sales tax. Do not switch countries repeatedly.",
      "Applies to mobile IAP memberships only — not API credits or web-only checkouts like Cursor.",
    ],
  },
  {
    id: "apple_gift_card",
    tabLabel: "苹果官网礼品卡",
    tabLabelEn: "Apple Gift Card",
    title: "路径 2 · 美区苹果官网买礼品卡充值",
    titleEn: "Path 2 · US Apple Store Gift Card",
    badge: "苹果可行",
    badgeEn: "iOS OK",
    tone: "ok",
    summary: "在 apple.com 美区网页端原价买电子礼品卡，充入美区 Apple ID 余额后再于 App 内购订阅，绕开跨区银行卡校验。",
    summaryEn: "Buy an official e-gift card on apple.com web checkout, redeem to your US Apple ID, then subscribe via App Store balance.",
    appliesTo: "Claude / ChatGPT / Gemini iOS 官方 App",
    appliesToEn: "Claude / ChatGPT / Gemini iOS Apps",
    steps: [
      {
        title: "国内 Visa / 万事达卡",
        titleEn: "Mainland Visa / MC",
        detail: "Safari Apple Pay 或网页游客模式",
        detailEn: "Safari Apple Pay or Guest",
      },
      {
        title: "apple.com 美区网页",
        titleEn: "apple.com US Web",
        detail: "零售收银台（非 App 内）；游客模式账单填中国拼音",
        detailEn: "Retail web (not App Store); CN billing",
      },
      {
        title: "兑换美区 Apple ID 余额",
        titleEn: "Redeem US Balance",
        detail: "首次建议 $10/$25 小额测试",
        detailEn: "Start with $10/$25 test",
      },
      {
        title: "Apple (MoR) 扣余额",
        titleEn: "Apple (MoR) Billing",
        detail: "App 内购续费，不再校验银行卡",
        detailEn: "Charges balance, no card check",
      },
    ],
    tips: [
      "必须走浏览器打开 apple.com/shop/gift-cards，不要在 iPhone App Store 或 Apple Store App 内买卡（容易直接拒付）。",
      "电脑端走游客模式（Continue as Guest）7 步即可：选 Email 电子卡 → 填自己邮箱 → 填国际卡 → Billing Address 选 China 并填拼音 → 确认 $0 税费下单。",
      "风控升级提示（@app_sail 实测）：部分美区 Apple ID 仅靠余额可能无法完成内购，系统仍会要求绑定一张卡或美区 PayPal 配合余额使用。",
      "切勿在第三方买长期 8 折/85 折卡密，混杂盗刷黑卡容易导致余额清零或封号；美区账号建议只登录在「媒体与购买项目」，免税州设在 Apple ID 资料里。",
    ],
    tipsEn: [
      "Always buy via browser at apple.com/shop/gift-cards, not inside the iOS App Store or Apple Store app.",
      "Guest Checkout on desktop works cleanly: select Email card → Continue as Guest → enter Visa/MC → Billing Country China (pinyin) → confirm $0 tax.",
      "Risk update (@app_sail): Apple increasingly requires a linked payment method (card or US PayPal) on some US Apple IDs before balance can check out.",
      "Avoid discounted third-party gift cards (stolen-card chargebacks risk balance wipe or bans). Keep your main iCloud separate from your US Media & Purchases ID.",
    ],
  },
  {
    id: "safari_apple_pay",
    tabLabel: "Safari 网页 Apple Pay",
    tabLabelEn: "Safari Apple Pay",
    title: "路径 3 · Safari 网页端 Apple Pay（仅外卡）",
    titleEn: "Path 3 · Safari Web Apple Pay (Non-CN)",
    badge: "仅外卡",
    badgeEn: "Non-CN Only",
    tone: "warn",
    summary: "绕开 App Store 直接在 iPhone Safari 网页端调起 Apple Pay。DPAN 强验证能大幅提高外卡通过率，但大陆卡仍可能因发卡国被拒。",
    summaryEn: "Checks out directly via Safari web Apple Pay (outside App Store IAP). Strong verification boosts non-CN cards, though CN cards are still flagged.",
    appliesTo: "港卡 / 新加坡卡 / 美卡 / Wise 等境外卡",
    appliesToEn: "HK / SG / US / Wise & overseas cards",
    steps: [
      {
        title: "境外卡绑定 Apple Pay",
        titleEn: "Non-CN Card in Wallet",
        detail: "美卡/新卡段优先，部分港卡可用",
        detailEn: "US/SG preferred; some HK OK",
      },
      {
        title: "钱包内设免税州账单地址",
        titleEn: "US Tax-Free Billing",
        detail: "钱包 → 卡详情 → 真实美国免税州地址",
        detailEn: "Use real US address (OR/DE)",
      },
      {
        title: "iPhone Safari 同源出口",
        titleEn: "Safari + Matching IP",
        detail: "可走 VPS Tailscale Exit Node",
        detailEn: "Route via VPS Tailscale Exit",
      },
      {
        title: "网页网关扣款成功",
        titleEn: "Web Gateway Approved",
        detail: "大陆卡因 card_country 仍会被拒",
        detailEn: "CN cards still hit card_country",
      },
    ],
    tips: [
      "一定要在 Safari 网页端 claude.ai / chatgpt.com 付款；App 内 Apple Pay 走的是 Apple IAP，只认商店地区卡。",
      "若账号在 VPS 上注册，建议把 VPS 设为 Tailscale Exit Node，让 iPhone Safari 无痕窗口确认与 VPS 同 IP 后再结账。",
      "地址生成器生成的地址容易被 Stripe 标记，优先使用真实朋友或合规转运/免税州地址。",
    ],
    tipsEn: [
      "Use Safari web checkout on claude.ai / chatgpt.com, not the in-app Apple Pay button (which invokes IAP).",
      "Match checkout IP with your registration VPS IP (e.g., via Tailscale Exit Node on iPhone).",
      "Generated fake addresses are frequently flagged; use a real tax-free US billing address.",
    ],
  },
  {
    id: "ios_us_paypal",
    tabLabel: "iOS 美区 PayPal",
    tabLabelEn: "US PayPal (iOS)",
    title: "路径 4 · iOS 内购 + 美区 PayPal（灰区备用）",
    titleEn: "Path 4 · iOS IAP via US PayPal (Gray Area)",
    badge: "灰区慎用",
    badgeEn: "Gray Area",
    tone: "warn",
    summary: "部分大陆/港卡无法直绑美区 Apple ID，可借道在 iPhone 设置里新建美区 PayPal 挂接内购，也可给礼品卡余额兜底。",
    summaryEn: "Bridge method linking an international card through US PayPal inside iOS Settings for Apple ID IAP or gift-card checkout fallback.",
    appliesTo: "备有美国手机号与国际卡的 iOS 用户",
    appliesToEn: "iOS users with a US phone number",
    steps: [
      {
        title: "美国手机号 + 国际卡",
        titleEn: "US Phone + Intl Card",
        detail: "需真实美号收验证码",
        detailEn: "Requires US SMS number",
      },
      {
        title: "iPhone 设置内建 PayPal",
        titleEn: "Create in iOS Settings",
        detail: "Apple 账户 → 付款与配送 → 国家选美国",
        detailEn: "Media & Purchases → PayPal (US)",
      },
      {
        title: "绑定美区 Apple ID",
        titleEn: "Link to US Apple ID",
        detail: "填免税州地址，可兜底礼品卡余额",
        detailEn: "Tax-free address; unlocks balance",
      },
      {
        title: "iOS App 内购扣款",
        titleEn: "iOS IAP Charge",
        detail: "灰区协议风险：绝不存余额",
        detailEn: "TOS gray area: keep $0 balance",
      },
    ],
    tips: [
      "PayPal 美国用户协议明确要求为美国居民（resident of the United States），属灰色地带，绝对不要在账户里留存资金。",
      "若美区礼品卡余额结账被要求必须绑卡，这是常见的无美卡替代兜底方案。",
    ],
    tipsEn: [
      "US PayPal TOS requires US residency — treat as gray area and never leave money inside PayPal balance.",
      "Useful mainly as a fallback when a US Apple ID demands a backup payment method alongside gift-card balance.",
    ],
  },
  {
    id: "appstore_direct",
    tabLabel: "App Store 直刷",
    tabLabelEn: "App Store Direct",
    title: "路径 5 · 美区 App Store 直接用 Apple Pay 扣国内卡",
    titleEn: "Path 5 · US App Store Direct CN Card",
    badge: "常见被拒",
    badgeEn: "Often Declined",
    tone: "bad",
    summary: "国内卡可以顺利绑进 Apple Wallet，但美区 App Store 结算时会校验发卡国家与商店地区一致，跨区卡容易被拦。",
    summaryEn: "Mainland cards can be added to Apple Wallet, but US App Store IAP enforces region matching between card issuer country and store region.",
    steps: [
      {
        title: "国内 Visa / 万事达卡",
        titleEn: "Mainland Visa / MC",
        detail: "发卡国标识为 CN",
        detailEn: "Issuer country = CN",
      },
      {
        title: "Apple Wallet 钱包",
        titleEn: "Apple Wallet",
        detail: "发卡行支持协议，可顺利绑卡",
        detailEn: "Wallet accepts card binding",
      },
      {
        title: "美区 App Store 计费校验",
        titleEn: "Storefront Region Check",
        detail: "要求付款方式与商店地区一致",
        detailEn: "Requires US-issued method",
      },
      {
        title: "扣款被拒绝",
        titleEn: "Payment Declined",
        detail: "能绑进钱包，但商店结算未通过",
        detailEn: "Bound OK, IAP charge fails",
      },
    ],
    tips: [
      "别把「能绑进 Apple Pay」等同于「能在美区 App Store 付款」，这是最常见的误判。",
      "改走路径 1（Google Play）或路径 2（美区官网礼品卡）。",
    ],
    tipsEn: [
      "Successfully binding a card to Apple Wallet does not mean US App Store IAP will accept it.",
      "Switch to Path 1 (Google Play) or Path 2 (US Apple Store gift cards).",
    ],
  },
  {
    id: "web_direct",
    tabLabel: "官网 / 网页钱包",
    tabLabelEn: "Web / Wallet Direct",
    title: "路径 6 · AI 官网直填卡 / 网页调起 Apple Pay 或 Google Pay",
    titleEn: "Path 6 · Direct Web Card or Web Wallet",
    badge: "常见被拒",
    badgeEn: "Often Declined",
    tone: "bad",
    summary: "在网页端点击 Apple Pay 或 Google Pay 只是调用钱包提交令牌，Stripe 等网关仍能读取底层发卡国、BIN 与发卡行。",
    summaryEn: "Web wallet buttons still route directly to Stripe/AI vendor as MoR, exposing card_country, card_bin, and card_issuer.",
    steps: [
      {
        title: "国内 Visa / 万事达卡",
        titleEn: "Mainland Visa / MC",
        detail: "直填卡号或调起网页钱包",
        detailEn: "Direct PAN or web wallet",
      },
      {
        title: "DPAN 令牌传递",
        titleEn: "DPAN Tokenization",
        detail: "仅替换明文卡号，仍带 CN 元数据",
        detailEn: "Hides PAN, keeps CN metadata",
      },
      {
        title: "Stripe 风控与 AVS 校验",
        titleEn: "Stripe Risk & AVS",
        detail: "比对 card_country / BIN / IP / 地址",
        detailEn: "Checks issuer, BIN, IP, AVS",
      },
      {
        title: "AI 厂商 (MoR) 拒付",
        titleEn: "Vendor (MoR) Decline",
        detail: "触发地区不支持或风控拦截",
        detailEn: "Region or risk block",
      },
    ],
    tips: [
      "同一张招行全币种 Visa：直刷/网页 Apple Pay 订 ChatGPT/Gemini/X/AWS/Cloudflare 可能过，但订 Claude 通常直接拒。",
      "若必须给 API 或 Cursor 网页收银台付款，通常需要真正支持地区的境外卡/公司卡或合规美卡。",
    ],
    tipsEn: [
      "The exact same CN Visa card may work on Cloudflare/AWS yet get hard-declined on Claude web checkout.",
      "Web-only services (API billing, Cursor) require a true supported-region card.",
    ],
  },
];

export const PAYMENT_CARD_TIERS: GuideCardTierItem[] = [
  {
    tier: "大陆国际卡",
    tierEn: "Mainland Intl",
    examples: "招行等银行 Visa / 万事达全币种卡",
    examplesEn: "CMB / major bank Visa & Mastercard",
    passRate: "走商店通道高",
    passRateEn: "High via IAP",
    note: "直刷 Claude 拒；优先 Google Play 内购或苹果官网买美区礼品卡。",
    noteEn: "Direct web fails on Claude; use Google Play IAP or apple.com e-gift cards.",
  },
  {
    tier: "港卡 / 新加坡卡",
    tierEn: "HK / SG Cards",
    examples: "香港虚拟/传统银行卡、新加坡新卡段",
    examplesEn: "HK banks (e.g. ZA/HSBC), SG cards",
    passRate: "中等偏高",
    passRateEn: "Med–High",
    note: "部分港卡可走 Safari Apple Pay 放行；注意境外账户风控，切忌快进快出。",
    noteEn: "Some pass Safari web Apple Pay; avoid sudden large pass-through transfers.",
  },
  {
    tier: "Wise / Revolut",
    tierEn: "Wise / Revolut",
    examples: "多币种账户与虚拟/实体卡",
    examplesEn: "Multi-currency debit accounts",
    passRate: "视卡段而定",
    passRateEn: "BIN-dependent",
    note: "护照可开门槛低，作为多通道备选卡测试，不同 BIN 通过率差异明显。",
    noteEn: "Accessible with passport; pass rate varies sharply by issuing BIN.",
  },
  {
    tier: "美卡（无/有 ITIN）",
    tierEn: "US Cards",
    examples: "新卡段美卡（免 ITIN 需护照+地址证明）或传统美卡（需 ITIN）",
    examplesEn: "US BIN fintech cards or ITIN banks (e.g. Capital One)",
    passRate: "高",
    passRateEn: "High",
    note: "真正美区 BIN，搭配干净美区 IP 与真实免税州地址，直付/API 成功率高。",
    noteEn: "True US BIN with matching IP & real tax-free address works well for web/API.",
  },
  {
    tier: "美国公司卡",
    tierEn: "US Business",
    examples: "US LLC + EIN + 商业银行（如 Mercury）",
    examplesEn: "US LLC + EIN + business bank (e.g. Mercury)",
    passRate: "最高 / 长期稳",
    passRateEn: "Highest",
    note: "适合团队/API/高频业务长期合规计费，成本与运维门槛最高。",
    noteEn: "Best for long-term compliant team & API billing; highest setup cost.",
  },
];

export const PAYMENT_RISK_NOTES: string[] = [
  "核心逻辑：一条路不通不代表卡不行，往往是通道没走对。先确认谁是 MoR，再换通道测试。",
  "封号是多维度的（IP + 支付 + 手机号 + 设备指纹）：即使 App Store 内购也有封号案例，付款成功只是第一步。",
  "防“双账号”误判：iOS 注册时若点「通过 Apple 登录」并隐藏邮箱，会和网页端 Gmail 变成两个独立账号（手机已扣款、网页仍免费）。",
  "防重复扣款：苹果余额不足时后台会自动重试，换安卓或网页另开前务必在原渠道彻底取消订阅。",
];

export const PAYMENT_RISK_NOTES_EN: string[] = [
  "Core rule: a decline often means the wrong rail, not a bad card. Check who acts as MoR and try a different channel.",
  "Bans are multi-factor (IP + billing + phone + fingerprint): IAP succeeds in hiding your BIN, not in guaranteeing immunity.",
  "Avoid split accounts: 'Sign in with Apple' (Hide My Email) creates a separate account from your web Gmail login.",
  "Avoid double billing: cancel the old store subscription completely before switching rails.",
];

export const HEALTH_CHECK_ITEMS: GuideChecklistItem[] = [
  {
    id: "proper_rail",
    weight: 25,
    label: "已匹配正确支付通道（大陆卡走 Google Play / 苹果官网礼品卡；未用大陆卡硬刷官网或 App Store 直付）",
    labelEn: "Matched payment rail (CN card via Google Play / official e-gift card; not raw web checkout)",
    defaultChecked: true,
  },
  {
    id: "dedicated_ip",
    weight: 25,
    label: "使用独享静态云主机 IP 或长期固定干净出口，避免多人共用脏 IP / 高频跨国切节点",
    labelEn: "Using a dedicated static cloud IP or clean fixed exit (no shared dirty proxy pool)",
    defaultChecked: false,
  },
  {
    id: "no_tainted",
    weight: 20,
    label: "当前项目未在被封号环境中使用过，或已完成 E1 零宽水印与历史去污",
    labelEn: "Current project is clean or sanitized from previously banned environments",
    defaultChecked: false,
  },
  {
    id: "strip_fp",
    weight: 15,
    label: "已开启 D3 时间/中文路径指纹剥离与 E1 零宽水印清洗",
    labelEn: "D3 timestamp/path scrubbing and E1 zero-width watermark stripping enabled",
    defaultChecked: true,
  },
  {
    id: "polite_eng",
    weight: 15,
    label: "全程使用平稳工程语言，避免情绪化辱骂与越狱试探；并确认注册/支付环境 IP 同源",
    labelEn: "Calm engineering tone with no jailbreak probing; checkout and session IPs aligned",
    defaultChecked: true,
  },
];

export const NETWORK_MYTHS: GuideConceptItem[] = [
  {
    term: "封号根因：多人共用 ≠ 机房属性",
    termEn: "Shared Abuse ≠ Datacenter ASN",
    desc: "全球工程师都在 AWS / GCP / Cloud Devbox 上跑 Claude Code。真正高危的是几十上百人共用的公共脏 IP，而非独享云静态 IP。",
    descEn: "Engineers run Claude Code on AWS/GCP devboxes daily. The real risk is hundreds of people sharing the same dirty IP, not a dedicated datacenter ASN.",
  },
  {
    term: "长连接稳定性：云骨干网碾压民用 NAT",
    termEn: "SSE Stability: Backbone > Consumer NAT",
    desc: "Claude Code 复杂任务会连续思考数分钟并保持 SSE 流式长连接。AWS 美西同区域延迟可达 1–5ms，而廉价住宅 ISP 多层 NAT 在晚高峰极易抖动超时。",
    descEn: "Claude Code relies on multi-minute SSE streams. Cloud backbone (e.g. AWS us-west-2, ~1–5ms in-region) avoids consumer NAT drops and peak-hour jitter.",
  },
  {
    term: "IP 寿命与可控性：Static IP 长期不变",
    termEn: "IP Longevity: Controllable Static IP",
    desc: "AWS Elastic IP / 云静态 IP 只要不释放就能长期固定、历史透明；所谓几十元“静态住宅”常由上游租约拼接，可能被电商/工作室污染或中途换 IP。",
    descEn: "Cloud static/elastic IPs remain yours indefinitely with known history, unlike resold 'static residential' leases often recycled across abuse pools.",
  },
  {
    term: "唯一注意：Persona 前置身份核验",
    termEn: "Only Catch: Persona KYC Check",
    desc: "Hosting / Datacenter ASN 在首次注册或首次升级 Pro / Max / Ultra 时更容易触发 Persona 核验（证件 + 实时自拍）；完成核验后日常体验非常稳定。",
    descEn: "Datacenter ASNs are more likely to trigger automated Persona ID/selfie checks at initial signup or upgrade. Once cleared, daily dev usage is rock-solid.",
  },
];

export const NETWORK_PATHS: GuidePathItem[] = [
  {
    id: "aws_static",
    tabLabel: "AWS 独享静态 IP",
    tabLabelEn: "AWS Static IP",
    title: "路径 1 · AWS 独享静态云主机（主力推荐）",
    titleEn: "Path 1 · AWS Dedicated Static IP (Recommended)",
    badge: "主力推荐",
    badgeEn: "Recommended",
    tone: "ok",
    summary: "Anthropic 算力深度依托 AWS。美西俄勒冈（us-west-2）独享实例绑定静态 / Elastic IP，可享云骨干网低抖动 SSE 长连接与完全可控的 IP 历史。",
    summaryEn: "Anthropic runs heavily on AWS infrastructure. An Oregon (us-west-2) instance with a static/Elastic IP gives ultra-stable SSE connections and clean IP ownership.",
    appliesTo: "重度 Claude Code / 长期 Agent 工作流",
    appliesToEn: "Heavy Claude Code & long Agent runs",
    steps: [
      {
        title: "AWS Lightsail / EC2",
        titleEn: "AWS Lightsail / EC2",
        detail: "优选美西俄勒冈 us-west-2，独享实例",
        detailEn: "Prefer us-west-2 Oregon",
      },
      {
        title: "绑定 Elastic / 静态 IP",
        titleEn: "Elastic / Static IP",
        detail: "不释放即永久固定，零多人污染",
        detailEn: "Long-lived, single-tenant",
      },
      {
        title: "BBR + 自建协议/组网",
        titleEn: "BBR + Self-Hosted Tunnel",
        detail: "sing-box Reality 或 Tailscale Exit",
        detailEn: "sing-box Reality / Tailscale",
      },
      {
        title: "直达 api.anthropic.com",
        titleEn: "api.anthropic.com",
        detail: "同区域测试 1–5ms，SSE 极稳",
        detailEn: "1–5ms in-region, solid SSE",
      },
    ],
    tips: [
      "重度开发者可直接把 Claude Code 跑在云主机 tmux 会话里（建议 ≥2GB RAM），本地合盖不断线、不丢上下文。",
      "Lightsail 套餐自带流量包、账单更可预测，新手防超额比 EC2 更省心。",
      "首次注册或升级 Pro/Max/Ultra 时如弹 Persona 核验属正常 Hosting ASN 现象，提前心理预期；通过后极稳。",
      "对 CN 直连线路优化不是刚需：常规国际线能连稳即可，若晚高峰波动再加前置跳板中转。",
    ],
    tipsEn: [
      "Power users can run Claude Code directly inside tmux on the cloud host (≥2GB RAM recommended).",
      "Lightsail offers predictable bundled bandwidth pricing compared to raw EC2 egress.",
      "Expect a higher chance of Persona verification at first signup/upgrade on Hosting ASNs.",
      "China-direct CN2 optimization is optional — stability and dedicated ownership matter far more.",
    ],
  },
  {
    id: "gcp_static",
    tabLabel: "GCP 静态 IP",
    tabLabelEn: "GCP Static IP",
    title: "路径 2 · Google Cloud (GCP) 静态 IP 节点",
    titleEn: "Path 2 · GCP Static IP Node",
    badge: "稳定备选",
    badgeEn: "Solid Backup",
    tone: "ok",
    summary: "依托谷歌全球骨干网，美西区域稳定性同样优秀；e2-micro 永久免费层适合做轻量代理出口或 Tailscale 跳板。",
    summaryEn: "Google's global backbone delivers reliable long-lived connections. The free-tier e2-micro works nicely as a lightweight exit node.",
    appliesTo: "轻量代理出口 / 预算敏感开发者",
    appliesToEn: "Lightweight exit / budget setups",
    steps: [
      {
        title: "GCP Compute Engine",
        titleEn: "GCP Compute Engine",
        detail: "美西 us-west1（e2-micro 免费层可选）",
        detailEn: "us-west1 (e2-micro free tier)",
      },
      {
        title: "预留静态外部 IP",
        titleEn: "Reserved External IP",
        detail: "避免重启换地址，归属清晰",
        detailEn: "Stable across restarts",
      },
      {
        title: "BBR + sing-box / 组网",
        titleEn: "BBR + sing-box / Mesh",
        detail: "仅做转发，省内存防 OOM",
        detailEn: "Keep lean (1GB RAM)",
      },
      {
        title: "谷歌骨干网稳定出口",
        titleEn: "GCP Backbone Exit",
        detail: "注意标准/高级层级流量计费",
        detailEn: "Watch network tier billing",
      },
    ],
    tips: [
      "免费层 e2-micro 仅 1GB 内存，非常适合跑代理转发，但直接跑大型 Claude Code 项目容易 OOM，开发挂机请选 ≥2GB 机型。",
      "务必留意 GCP 免费额度限制（区域、磁盘类型与出站流量层级），防止误产生高额账单。",
    ],
    tipsEn: [
      "Free-tier e2-micro (1GB RAM) is great for proxying, not heavy local Claude Code builds (use ≥2GB RAM).",
      "Double-check GCP free-tier region, disk type, and egress billing rules to avoid surprise charges.",
    ],
  },
  {
    id: "oracle_oci",
    tabLabel: "Oracle 甲骨文云",
    tabLabelEn: "Oracle Cloud",
    title: "路径 3 · Oracle Cloud (甲骨文云 / OCI) 高配挂机",
    titleEn: "Path 3 · Oracle Cloud (OCI) Always-On",
    badge: "高配挂机",
    badgeEn: "High Spec",
    tone: "warn",
    summary: "免费层 AMD/ARM 性能极其强劲（最高 4C24G），适合 24h 挂机运行 Claude Code 与多代理任务，但注册门槛与 IP 段差异需注意。",
    summaryEn: "Generous ARM/AMD specs (up to 4C/24GB free tier) make OCI ideal for 24/7 devboxes, though signups are strict and IP reputation varies.",
    appliesTo: "24h 远程开发机 / 容器与自动化挂机",
    appliesToEn: "24/7 remote devbox & automation",
    steps: [
      {
        title: "OCI AMD / ARM 实例",
        titleEn: "OCI AMD / ARM VM",
        detail: "最高 4C24G，大内存跑代码不爆",
        detailEn: "Up to 4C/24GB RAM",
      },
      {
        title: "Reserved Public IP",
        titleEn: "Reserved Public IP",
        detail: "绑固定公网 IP + VCN 安全列表放行",
        detailEn: "Static IP + VCN rules",
      },
      {
        title: "BBR + 防火墙 + tmux",
        titleEn: "BBR + Firewall + tmux",
        detail: "同时放行云端 VCN 与系统 ufw/iptables",
        detailEn: "Open VCN & OS firewall",
      },
      {
        title: "远程开发或链式出口",
        titleEn: "Devbox or Chained Exit",
        detail: "若 IP 段偏严可链式接 AWS 出口",
        detailEn: "Chain to clean exit if needed",
      },
    ],
    tips: [
      "甲骨文双层防火墙常踩坑：除了 OCI 控制台 VCN Security List，还必须放行系统自带的 iptables/ufw 规则。",
      "若用免费机，注意避免长期零负载触发空闲回收策略；ARM 实例申请不到时可考虑按量付费升级账户。",
      "部分热门地区 OCI IP 段历史滥用较多；稳妥做法是用它做高配开发机，AI 出口可配合 Tailscale/链式切到 AWS 干净静态 IP。",
    ],
    tipsEn: [
      "OCI has two firewalls: open both the VCN Security List and OS-level iptables/ufw rules.",
      "Keep free-tier VMs lightly active to avoid idle reclamation.",
      "If your OCI IP block has noisy history, use OCI as the devbox and route AI egress via a clean AWS static IP.",
    ],
  },
  {
    id: "self_host_opt",
    tabLabel: "自建优化与分流",
    tabLabelEn: "Self-Host & Route",
    title: "路径 4 · 自建节点 + 客户端精准分流（CN 优化非刚需）",
    titleEn: "Path 4 · Self-Hosted Node & Split Routing",
    badge: "工程推荐",
    badgeEn: "Best Practice",
    tone: "info",
    summary: "不需要盲追昂贵 CN2 GIA 线路。常规国际线大厂 VPS 开启 BBR + 现代协议，并在本地按域名精准分流锁死出口，就能兼顾速度与账号一致性。",
    summaryEn: "Expensive CN2 lines are optional. Enable BBR + modern transport on a standard cloud VPS, then pin AI domains to that single exit with remote DNS.",
    appliesTo: "本地终端跑 Claude Code + 浏览器/手机同源",
    appliesToEn: "Local CLI + browser + phone alignment",
    steps: [
      {
        title: "常规国际线大厂 VPS",
        titleEn: "Standard Cloud VPS",
        detail: "无需高价 CN2；抖动再加跳板",
        detailEn: "CN opt optional; add relay if needed",
      },
      {
        title: "Linux 开启原生 BBR",
        titleEn: "Enable Linux BBR",
        detail: "降低丢包抖动，稳住长连接",
        detailEn: "Resilient TCP congestion ctrl",
      },
      {
        title: "sing-box / Xray / Tailscale",
        titleEn: "sing-box / Xray / Tailscale",
        detail: "Reality 抗干扰；高丢包用 Hy2",
        detailEn: "Reality or Hysteria 2",
      },
      {
        title: "按域名锁死出口 + 远程 DNS",
        titleEn: "Pin Domains + Remote DNS",
        detail: "anthropic.com/claude.ai 走固定 IP",
        detailEn: "Pin AI domains, prevent leaks",
      },
    ],
    tips: [
      "在 Clash Verge Rev / sing-box 中将 anthropic.com、claude.ai、sentry.io 锁死到唯一固定独享节点，日常下载/视频走其他线路避免污染和抢带宽。",
      "务必开启远程 DNS（DoH/DoT）解析，防止本地 DNS 泄露或 CDN 调度异常。",
      "使用 Tailscale Exit Node 时，必须在 AWS / GCP / OCI 安全组放行 UDP 41641，否则会走 DERP 中继导致速度大幅下降。",
    ],
    tipsEn: [
      "Pin anthropic.com, claude.ai, and sentry.io to one dedicated node so bulk traffic never mixes or flips IPs.",
      "Enable remote DNS (DoH/DoT) to avoid DNS leaks and mismatched CDN routing.",
      "Open UDP 41641 in your cloud security group for direct Tailscale connections (avoiding slow DERP relays).",
    ],
  },
  {
    id: "shared_isp",
    tabLabel: "共享住宅 ISP (避坑)",
    tabLabelEn: "Shared ISP (Avoid)",
    title: "路径 5 · 廉价“原生静态住宅 ISP”/ 公共机场节点",
    titleEn: "Path 5 · Shared 'Residential ISP' / Proxy Pools",
    badge: "谨慎避坑",
    badgeEn: "Risky",
    tone: "bad",
    summary: "别被“住宅 IP”标签绑架：几十元/月的拼车静态住宅往往经过多层 NAT 与上游租约拼接，晚高峰抖动断流且历史信誉早已污染。",
    summaryEn: "Avoid being lured by the 'residential' label: cheap resold ISP proxies use stacked NAT, suffer peak-hour drops, and carry polluted shared history.",
    steps: [
      {
        title: "廉价住宅 ISP / 公共节点",
        titleEn: "Cheap Resold ISP Proxy",
        detail: "上游拼接租约，可能随时换 IP",
        detailEn: "Stacked leases, unstable IP",
      },
      {
        title: "多层 NAT 与多人混用",
        titleEn: "Multi-NAT & Shared Pool",
        detail: "跨境电商/批量起号污染记录",
        detailEn: "Abuse history from other users",
      },
      {
        title: "晚高峰抖动与超时断开",
        titleEn: "Peak Jitter & Timeouts",
        detail: "上游超时策略打断 SSE 流",
        detailEn: "Breaks long SSE streams",
      },
      {
        title: "任务中断 / 连坐风控",
        titleEn: "Drops & Linked Bans",
        detail: "仅适合偶尔网页聊，不适合开发",
        detailEn: "Poor fit for Claude Code",
      },
    ],
    tips: [
      "真正值得关注的从来不是「住宅还是机房」的标签，而是：谁在使用这颗 IP、过去被怎样使用、长连接稳不稳定。",
      "如果你只偶尔打开网页聊几句，不必专门租云主机；但只要每天重度跑 Claude Code / Agent，优先选独享静态云 IP。",
    ],
    tipsEn: [
      "What actually matters is not the 'residential' label, but exclusive ownership, clean history, and long-connection stability.",
      "Fine for occasional web chats, risky and frustrating for daily heavy Claude Code workflows.",
    ],
  },
];

export const NETWORK_COMPARE_ROWS: NetworkCompareRow[] = [
  {
    provider: "AWS Lightsail / EC2",
    ipStability: "极高 (Elastic IP)",
    ipStabilityEn: "Very High (Elastic IP)",
    sseQuality: "极佳 (同云骨干 1–5ms)",
    sseQualityEn: "Best (1–5ms in-region)",
    devboxFit: "优 (Lightsail 简单)",
    devboxFitEn: "Great (easy billing)",
    difficulty: "低–中",
    difficultyEn: "Low–Med",
    note: "首推美西 us-west-2；首次注册/升级易遇 Persona。",
    noteEn: "Top pick: us-west-2. Persona check possible at signup.",
  },
  {
    provider: "Google Cloud (GCP)",
    ipStability: "高 (预留静态 IP)",
    ipStabilityEn: "High (Reserved IP)",
    sseQuality: "优 (谷歌骨干网)",
    sseQualityEn: "Great (GCP backbone)",
    devboxFit: "中 (e2-micro 1G 偏小)",
    devboxFitEn: "Mid (e2-micro 1GB RAM)",
    difficulty: "中",
    difficultyEn: "Medium",
    note: "适合做轻量出口；留意免费层流量计费规则。",
    noteEn: "Good lightweight exit; watch egress billing rules.",
  },
  {
    provider: "Oracle Cloud (OCI)",
    ipStability: "高 (Reserved IP)",
    ipStabilityEn: "High (Reserved IP)",
    sseQuality: "良–优",
    sseQualityEn: "Good–Great",
    devboxFit: "极强 (免费 ARM 4C24G)",
    devboxFitEn: "Strongest (4C/24GB)",
    difficulty: "高 (注册/双防火墙)",
    difficultyEn: "High (signup/VCN)",
    note: "24h 挂机神器；冷门段可链式切干净出口。",
    noteEn: "Ideal 24/7 devbox; chain exit if IP block is noisy.",
  },
  {
    provider: "共享住宅 ISP / 机场",
    ipStability: "低 (租约可能变更)",
    ipStabilityEn: "Low (lease churn)",
    sseQuality: "差 (NAT/晚高峰抖动)",
    sseQualityEn: "Poor (NAT/jitter)",
    devboxFit: "不适用",
    devboxFitEn: "N/A",
    difficulty: "极低",
    difficultyEn: "Very Low",
    note: "仅适合轻度网页聊；重度开发容易断线连坐。",
    noteEn: "Light chat only; poor for heavy Claude Code.",
  },
];

export const NETWORK_SNIPPETS: NetworkSnippetItem[] = [
  {
    id: "bbr",
    title: "Linux 一键开启并验证 BBR",
    titleEn: "Enable & Verify Linux BBR",
    desc: "适用 Ubuntu 20+/Debian 11+，降低高延迟链路丢包对 SSE 长连接的影响。",
    descEn: "Ubuntu 20+/Debian 11+: improves long-lived SSE resilience over high-latency links.",
    code: [
      'echo "net.core.default_qdisc=fq" | sudo tee -a /etc/sysctl.conf',
      'echo "net.ipv4.tcp_congestion_control=bbr" | sudo tee -a /etc/sysctl.conf',
      "sudo sysctl -p",
      "sysctl net.ipv4.tcp_congestion_control",
    ].join("\n"),
  },
  {
    id: "claude_proxy",
    title: "本地终端 Claude Code 代理环境变量",
    titleEn: "Local Terminal Proxy Env for Claude Code",
    desc: "假设本地 Clash Verge Rev / sing-box 混合端口为 7890，确保 CLI 走固定独享出口。",
    descEn: "Assumes local Clash/sing-box mixed port 7890 so CLI routes via your pinned exit.",
    code: [
      "# PowerShell (Windows)",
      '$env:HTTP_PROXY="http://127.0.0.1:7890"; $env:HTTPS_PROXY="http://127.0.0.1:7890"',
      "",
      "# bash / zsh (macOS / Linux)",
      'export http_proxy="http://127.0.0.1:7890" https_proxy="http://127.0.0.1:7890"',
    ].join("\n"),
  },
  {
    id: "tailscale_port",
    title: "Tailscale Exit Node 放行要点",
    titleEn: "Tailscale Exit Node Checklist",
    desc: "AWS 安全组 / GCP 防火墙 / OCI VCN Security List 均需放行 UDP 41641，否则退回 DERP 中继。",
    descEn: "Open UDP 41641 in cloud firewall rules to allow direct peer-to-peer tunnels.",
    code: [
      "# VPS 上开启转发并广播 Exit Node",
      "echo 'net.ipv4.ip_forward = 1' | sudo tee -a /etc/sysctl.conf",
      "sudo sysctl -p",
      "sudo tailscale up --advertise-exit-node",
      "# 云防火墙入站规则放行: UDP 41641",
    ].join("\n"),
  },
];

export const NETWORK_CHECKLIST_ITEMS: GuideChecklistItem[] = [
  {
    id: "single_tenant",
    weight: 30,
    label: "出口 IP 为本人独享（未与他人共用公共代理池或拼车住宅节点）",
    labelEn: "Dedicated single-tenant IP (not shared with proxy pools)",
    defaultChecked: true,
  },
  {
    id: "static_pinned",
    weight: 25,
    label: "已绑定静态 IP 并在客户端按域名锁死（anthropic.com / claude.ai 不频繁跳国）",
    labelEn: "Static IP pinned by domain (no country hopping)",
    defaultChecked: true,
  },
  {
    id: "bbr_sse",
    weight: 20,
    label: "已开启 BBR（或同区云主机 tmux 直跑），长时 SSE 思考不频繁中断",
    labelEn: "BBR enabled (or remote tmux devbox) for stable SSE streams",
    defaultChecked: false,
  },
  {
    id: "dns_clean",
    weight: 15,
    label: "已配置远程 DNS (DoH/DoT) 防泄漏，且支付端与注册端 IP 保持同源",
    labelEn: "Remote DNS enabled and checkout IP aligned with account IP",
    defaultChecked: false,
  },
  {
    id: "persona_ready",
    weight: 10,
    label: "知晓 Hosting ASN 在首次注册/升级时可能触发 Persona 核验，通过后稳态运行",
    labelEn: "Prepared for possible Persona check on first signup/upgrade on cloud ASNs",
    defaultChecked: true,
  },
];
