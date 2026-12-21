import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Globe,
  Info,
  Server,
  Terminal,
  XCircle,
} from "lucide-react";
import {
  HEALTH_CHECK_ITEMS,
  NETWORK_CHECKLIST_ITEMS,
  NETWORK_COMPARE_ROWS,
  NETWORK_MYTHS,
  NETWORK_PATHS,
  NETWORK_SNIPPETS,
  PAYMENT_CARD_TIERS,
  PAYMENT_CORE_CONCEPTS,
  PAYMENT_PATHS,
  PAYMENT_RISK_NOTES,
  PAYMENT_RISK_NOTES_EN,
  type GuideChecklistItem,
  type GuidePathItem,
  type GuideTone,
} from "../utils/inspection-guides";

const TONE_STYLES: Record<
  GuideTone,
  {
    badge: string;
    cardBorder: string;
    finalBox: string;
    finalTitle: string;
    finalDetail: string;
    icon: "ok" | "warn" | "bad" | "info";
  }
> = {
  ok: {
    badge: "border-emerald-200 bg-emerald-50 text-emerald-700",
    cardBorder: "border-slate-200",
    finalBox: "border-emerald-300 bg-emerald-50/90",
    finalTitle: "text-emerald-900",
    finalDetail: "text-emerald-700",
    icon: "ok",
  },
  warn: {
    badge: "border-amber-200 bg-amber-50 text-amber-800",
    cardBorder: "border-slate-200",
    finalBox: "border-amber-300 bg-amber-50/90",
    finalTitle: "text-amber-950",
    finalDetail: "text-amber-800",
    icon: "warn",
  },
  bad: {
    badge: "border-rose-200 bg-rose-50 text-rose-700",
    cardBorder: "border-rose-200/80",
    finalBox: "border-rose-300 bg-rose-50/90",
    finalTitle: "text-rose-900",
    finalDetail: "text-rose-700",
    icon: "bad",
  },
  info: {
    badge: "border-blue-200 bg-blue-50 text-blue-700",
    cardBorder: "border-blue-200/70",
    finalBox: "border-blue-300 bg-blue-50/90",
    finalTitle: "text-blue-900",
    finalDetail: "text-blue-700",
    icon: "info",
  },
};

function StatusBadgeIcon({ tone }: { tone: GuideTone }) {
  if (tone === "ok") return <CheckCircle2 className="h-3 w-3 shrink-0" />;
  if (tone === "bad") return <XCircle className="h-3 w-3 shrink-0" />;
  if (tone === "warn") return <AlertTriangle className="h-3 w-3 shrink-0" />;
  return <Info className="h-3 w-3 shrink-0" />;
}

function PathFlowCard({
  item,
  isZh,
  showTipsExpanded,
}: {
  item: GuidePathItem;
  isZh: boolean;
  showTipsExpanded: boolean;
}) {
  const [tipsOpen, setTipsOpen] = useState(showTipsExpanded);
  const style = TONE_STYLES[item.tone];
  const tips = isZh ? item.tips : item.tipsEn;
  const effectiveOpen = showTipsExpanded || tipsOpen;

  return (
    <div className={`rounded-xl border bg-white p-3.5 shadow-2xs transition ${style.cardBorder}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-bold text-slate-900">
            {isZh ? item.title : item.titleEn}
          </div>
          {(item.appliesTo || item.appliesToEn) && (
            <div className="mt-0.5 text-[10px] font-medium text-slate-500">
              {isZh ? `适用：${item.appliesTo}` : `Applies to: ${item.appliesToEn}`}
            </div>
          )}
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${style.badge}`}
        >
          <StatusBadgeIcon tone={item.tone} />
          <span>{isZh ? item.badge : item.badgeEn}</span>
        </span>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
        {isZh ? item.summary : item.summaryEn}
      </p>

      {/* 横向步骤流程图（复刻路径对比卡片交互风格） */}
      <div className="mt-3 overflow-x-auto pb-1">
        <div className="flex min-w-[500px] items-stretch gap-1.5">
          {item.steps.map((step, idx) => {
            const isLast = idx === item.steps.length - 1;
            return (
              <React.Fragment key={`${item.id}_step_${idx}`}>
                <div
                  className={`flex flex-1 flex-col justify-center rounded-lg border px-2.5 py-2 transition ${
                    isLast ? style.finalBox : "border-slate-200 bg-slate-50/90"
                  }`}
                >
                  <div
                    className={`text-[10.5px] font-bold leading-snug ${
                      isLast ? style.finalTitle : "text-slate-900"
                    }`}
                  >
                    {isZh ? step.title : step.titleEn}
                  </div>
                  <div
                    className={`mt-1 text-[10px] leading-snug ${
                      isLast ? style.finalDetail : "text-slate-500"
                    }`}
                  >
                    {isZh ? step.detail : step.detailEn}
                  </div>
                </div>
                {!isLast && (
                  <div className="flex shrink-0 items-center justify-center text-slate-400">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {tips.length > 0 && (
        <div className="mt-2 border-t border-slate-100 pt-2">
          {!showTipsExpanded && (
            <button
              type="button"
              onClick={() => setTipsOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-500 hover:text-slate-800"
            >
              {effectiveOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              <span>{isZh ? `实操要点与避坑 (${tips.length})` : `Practical notes (${tips.length})`}</span>
            </button>
          )}
          {effectiveOpen && (
            <ul className={`${showTipsExpanded ? "" : "mt-1.5"} space-y-1 text-[10.5px] leading-relaxed text-slate-600`}>
              {tips.map((t, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function PathSelectorSection({
  title,
  paths,
  isZh,
}: {
  title: string;
  paths: GuidePathItem[];
  isZh: boolean;
}) {
  const [selected, setSelected] = useState<string>("all");
  const visiblePaths = selected === "all" ? paths : paths.filter((p) => p.id === selected);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5 text-[12px] font-bold text-slate-900">
        <span className="h-2 w-2 rounded-full bg-orange-500" />
        <span>{title}</span>
      </div>

      {/* 横排路径选择胶囊 */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setSelected("all")}
          className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
            selected === "all"
              ? "border-orange-400 bg-orange-50 text-orange-700 shadow-2xs"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          }`}
        >
          {isZh ? "全路径总览" : "All Paths"}
        </button>
        {paths.map((p) => {
          const active = selected === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelected(p.id)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                active
                  ? "border-orange-400 bg-orange-50 text-orange-700 shadow-2xs"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              {isZh ? p.tabLabel : p.tabLabelEn}
            </button>
          );
        })}
      </div>

      <div className="space-y-2.5">
        {visiblePaths.map((item) => (
          <PathFlowCard
            key={item.id}
            item={item}
            isZh={isZh}
            showTipsExpanded={selected !== "all"}
          />
        ))}
      </div>
    </div>
  );
}

function ScoreChecklistCard({
  title,
  items,
  isZh,
}: {
  title: string;
  items: GuideChecklistItem[];
  isZh: boolean;
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const item of items) {
      if (item.defaultChecked) init[item.id] = true;
    }
    return init;
  });

  const score = items.reduce((sum, item) => sum + (checked[item.id] ? item.weight : 0), 0);

  return (
    <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2 pb-1">
        <span className="text-[11.5px] font-bold text-slate-900">{title}</span>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold ${
            score >= 80
              ? "bg-emerald-100 text-emerald-800"
              : score >= 50
                ? "bg-amber-100 text-amber-800"
                : "bg-rose-100 text-rose-800"
          }`}
        >
          {score} / 100
        </span>
      </div>
      {items.map((item) => (
        <label
          key={item.id}
          className="flex cursor-pointer items-start gap-2 rounded-lg p-1.5 hover:bg-slate-50"
        >
          <input
            type="checkbox"
            checked={Boolean(checked[item.id])}
            onChange={(e) => setChecked((prev) => ({ ...prev, [item.id]: e.target.checked }))}
            className="mt-0.5 h-3.5 w-3.5 accent-emerald-600"
          />
          <span className="text-[11px] leading-snug text-slate-700">
            {isZh ? item.label : item.labelEn}
          </span>
        </label>
      ))}
    </div>
  );
}

export function PaymentInspectionPanel({ isZh }: { isZh: boolean }) {
  const [conceptsOpen, setConceptsOpen] = useState(false);
  const [cardsOpen, setCardsOpen] = useState(false);
  const riskNotes = isZh ? PAYMENT_RISK_NOTES : PAYMENT_RISK_NOTES_EN;

  return (
    <div className="space-y-3.5">
      {/* 核心结论横幅（以 @app_sail 为主 + @ruofeng_x 原理） */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/75 p-3 text-amber-950">
        <div className="text-[11.5px] font-bold text-amber-900">
          {isZh
            ? "核心原则：付不了钱，往往不是卡不行，而是通道没走对"
            : "Core rule: declines usually come from the wrong payment rail, not the card"}
        </div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-amber-900/90">
          {isZh
            ? "同一张大陆 Visa/万事达卡，结果取决于两件事：① 谁是实际收款方（MoR 是否校验发卡行）；② 走哪条通道（商店内购 / 官网礼品卡 / 网页钱包 / 直刷）。"
            : "The exact same card yields different results depending on (1) who acts as Merchant of Record (MoR) and (2) which rail you choose."}
        </p>
      </div>

      {/* 交互式路径对比 */}
      <PathSelectorSection
        title={isZh ? `${PAYMENT_PATHS.length} 条常见支付链路对比` : `${PAYMENT_PATHS.length} Payment Path Comparisons`}
        paths={PAYMENT_PATHS}
        isZh={isZh}
      />

      {/* 折叠区：5 个核心概念 */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setConceptsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-left text-[11.5px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          <span className="flex items-center gap-1.5">
            {conceptsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <span>{isZh ? "5 个支付核心概念（BIN / MoR / DPAN 等）" : "5 Core Concepts (BIN / MoR / DPAN)"}</span>
          </span>
          <span className="font-mono text-[10px] text-slate-500">{PAYMENT_CORE_CONCEPTS.length}</span>
        </button>
        {conceptsOpen && (
          <div className="divide-y divide-slate-100 px-3 py-1.5">
            {PAYMENT_CORE_CONCEPTS.map((c) => (
              <div key={c.term} className="py-2">
                <div className="text-[11px] font-bold text-slate-900">{isZh ? c.term : c.termEn}</div>
                <div className="mt-0.5 text-[10.5px] leading-relaxed text-slate-600">
                  {isZh ? c.desc : c.descEn}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 折叠区：6 类卡分层速查 */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setCardsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-left text-[11.5px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          <span className="flex items-center gap-1.5">
            {cardsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <span>{isZh ? "各类卡片分层参考（大陆 / 港 / 新 / Wise / 美卡 / 公司卡）" : "Card Tier Reference"}</span>
          </span>
          <span className="font-mono text-[10px] text-slate-500">{PAYMENT_CARD_TIERS.length}</span>
        </button>
        {cardsOpen && (
          <div className="overflow-x-auto p-2.5">
            <table className="w-full min-w-[460px] border-collapse text-left text-[10.5px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "卡种" : "Tier"}</th>
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "代表" : "Examples"}</th>
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "通过率" : "Pass Rate"}</th>
                  <th className="py-1.5 font-semibold">{isZh ? "建议" : "Notes"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {PAYMENT_CARD_TIERS.map((row) => (
                  <tr key={row.tier}>
                    <td className="py-2 pr-2 font-semibold text-slate-900 whitespace-nowrap">
                      {isZh ? row.tier : row.tierEn}
                    </td>
                    <td className="py-2 pr-2 text-slate-600">{isZh ? row.examples : row.examplesEn}</td>
                    <td className="py-2 pr-2 whitespace-nowrap font-medium text-emerald-700">
                      {isZh ? row.passRate : row.passRateEn}
                    </td>
                    <td className="py-2 text-slate-600">{isZh ? row.note : row.noteEn}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 风险提示清单 */}
      <div className="rounded-xl border border-rose-200 bg-rose-50/55 p-3">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-rose-800">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{isZh ? "支付风控与踩坑提醒" : "Risk & Pitfall Reminders"}</span>
        </div>
        <ul className="mt-1.5 space-y-1 text-[10.5px] leading-relaxed text-rose-950/90">
          {riskNotes.map((n, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-rose-400" />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* 账号健康度自检 */}
      <ScoreChecklistCard
        title={isZh ? "Claude 账号与支付健康度自检" : "Account & Payment Health Check"}
        items={HEALTH_CHECK_ITEMS}
        isZh={isZh}
      />

      <div className="text-[10px] leading-relaxed text-slate-400">
        {isZh
          ? "整理参考：X @app_sail（支付通道与多卡种框架为主）与 @ruofeng_x（MoR/DPAN 原理解析及游客模式实测）。风控策略可能随官方调整。"
          : "Sources: X @app_sail (primary rail & card framework) and @ruofeng_x (MoR/DPAN & guest checkout notes). Policies evolve over time."}
      </div>
    </div>
  );
}

export function NetworkEnvironmentPanel({ isZh }: { isZh: boolean }) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(true);
  const [snippetsOpen, setSnippetsOpen] = useState(false);

  const handleCopy = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-3.5">
      {/* 核心观点横幅 */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-3 text-emerald-950">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-emerald-900">
          <Globe className="h-3.5 w-3.5 shrink-0" />
          <span>
            {isZh
              ? "别被“住宅 IP”标签绑架了：稳定、独享、可控 > 住宅标签"
              : "Don't chase the 'residential' label: dedicated, stable, controllable wins"}
          </span>
        </div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-emerald-900/90">
          {isZh
            ? "对高频运行 Claude Code 的重度开发者，一颗独享的海外主流云机房静态 IP（AWS / GCP / Oracle），在 SSE 长连接稳定性、IP 寿命与历史纯净度上远胜廉价共享“静态住宅 ISP”。"
            : "For heavy Claude Code users, a single-tenant static cloud IP (AWS/GCP/OCI) beats cheap shared 'static residential ISP' proxies in SSE stability, longevity, and clean history."}
        </p>
      </div>

      {/* 4 个核心认知卡片 */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {NETWORK_MYTHS.map((m) => (
          <div key={m.term} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-bold text-slate-900">{isZh ? m.term : m.termEn}</div>
            <div className="mt-1 text-[10.5px] leading-relaxed text-slate-600">
              {isZh ? m.desc : m.descEn}
            </div>
          </div>
        ))}
      </div>

      {/* 交互式网络路径对比 */}
      <PathSelectorSection
        title={isZh ? `${NETWORK_PATHS.length} 条稳定网络与部署路径对比` : `${NETWORK_PATHS.length} Network & Deployment Paths`}
        paths={NETWORK_PATHS}
        isZh={isZh}
      />

      {/* 三大厂 + 共享住宅 速查对比表 */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setCompareOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-left text-[11.5px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          <span className="flex items-center gap-1.5">
            {compareOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Server className="h-3.5 w-3.5 text-slate-500" />
            <span>{isZh ? "三大厂云主机 vs 共享住宅 ISP 选型对比" : "Cloud Providers vs Shared ISP Comparison"}</span>
          </span>
        </button>
        {compareOpen && (
          <div className="overflow-x-auto p-2.5">
            <table className="w-full min-w-[500px] border-collapse text-left text-[10.5px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "方案" : "Provider"}</th>
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "IP 稳定性" : "IP Stability"}</th>
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "SSE 长连接" : "SSE Stream"}</th>
                  <th className="py-1.5 pr-2 font-semibold">{isZh ? "挂机开发" : "Devbox"}</th>
                  <th className="py-1.5 font-semibold">{isZh ? "要点" : "Key Note"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {NETWORK_COMPARE_ROWS.map((row) => (
                  <tr key={row.provider}>
                    <td className="py-2 pr-2 font-semibold text-slate-900 whitespace-nowrap">
                      {row.provider}
                    </td>
                    <td className="py-2 pr-2 whitespace-nowrap">
                      {isZh ? row.ipStability : row.ipStabilityEn}
                    </td>
                    <td className="py-2 pr-2 whitespace-nowrap">
                      {isZh ? row.sseQuality : row.sseQualityEn}
                    </td>
                    <td className="py-2 pr-2 whitespace-nowrap">
                      {isZh ? row.devboxFit : row.devboxFitEn}
                    </td>
                    <td className="py-2 text-slate-600">{isZh ? row.note : row.noteEn}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 自建优化常用命令速查（一键复制） */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setSnippetsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-left text-[11.5px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          <span className="flex items-center gap-1.5">
            {snippetsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Terminal className="h-3.5 w-3.5 text-slate-500" />
            <span>{isZh ? "自建优化常用命令（BBR / 终端代理 / Tailscale）" : "Self-Hosting Snippets (BBR / Proxy / Tailscale)"}</span>
          </span>
          <span className="font-mono text-[10px] text-slate-500">{NETWORK_SNIPPETS.length}</span>
        </button>
        {snippetsOpen && (
          <div className="space-y-2.5 p-3">
            {NETWORK_SNIPPETS.map((s) => (
              <div key={s.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold text-slate-900">
                      {isZh ? s.title : s.titleEn}
                    </div>
                    <div className="text-[10px] text-slate-500">{isZh ? s.desc : s.descEn}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(s.id, s.code)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {copiedId === s.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedId === s.id ? (isZh ? "已复制" : "Copied") : isZh ? "复制" : "Copy"}</span>
                  </button>
                </div>
                <pre className="mt-2 overflow-x-auto rounded-md bg-slate-900 px-2.5 py-2 font-mono text-[10px] leading-relaxed text-slate-100">
                  {s.code}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Persona 提醒 */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/65 p-3">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-amber-900">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{isZh ? "机房 IP 唯一特别注意：Persona 身份核验" : "Only Caveat on Cloud IPs: Persona Verification"}</span>
        </div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-amber-950/90">
          {isZh
            ? "云厂商 IP 通常会被标记为 Hosting / Datacenter ASN。在首次注册或刚点击升级 Pro / Max / Ultra 时更容易触发 Persona 真人核验（证件 + 实时自拍）；完成此环节后，日常使用与长时开发极为稳定。"
            : "Cloud ASNs may trigger Persona ID + live selfie checks during initial signup or plan upgrades (Pro/Max/Ultra). Once cleared, day-to-day usage is highly stable."}
        </p>
      </div>

      {/* 网络环境自检 */}
      <ScoreChecklistCard
        title={isZh ? "网络环境稳定性自检" : "Network Stability Self-Check"}
        items={NETWORK_CHECKLIST_ITEMS}
        isZh={isZh}
      />
    </div>
  );
}
