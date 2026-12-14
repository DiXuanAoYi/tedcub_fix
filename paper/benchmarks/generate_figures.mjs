#!/usr/bin/env node
/**
 * Generates publication-grade vector SVG figures directly from the EOQ simulation
 * for the SOP.md × Tedcub Joint Technical Report (v2.1).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "../figures");
fs.mkdirSync(outDir, { recursive: true });

function simulateHorizon({ N = 500, P = 22000, g = 2139, alpha = 0.10, beta = 1.00, limit = Infinity, cliffLimit = 200000, cliffMult = 1.0 }) {
  let windowTokens = 0;
  let totalCostEq = 0;
  let totalRead = 0;
  let totalUncached = 0;
  let stepsInSeg = 0;
  for (let step = 0; step < N; step++) {
    if (stepsInSeg > 0 && windowTokens >= limit) {
      stepsInSeg = 0;
      windowTokens = 0;
    }
    let stepUncached = 0;
    let stepCached = 0;
    if (stepsInSeg === 0) {
      stepUncached = P + g;
      windowTokens = P + g;
    } else {
      stepCached = windowTokens;
      stepUncached = g;
      windowTokens += g;
    }
    const tierMult = windowTokens >= cliffLimit ? cliffMult : 1.0;
    totalUncached += stepUncached;
    totalRead += stepCached;
    totalCostEq += tierMult * (beta * stepUncached + alpha * stepCached);
    stepsInSeg++;
  }
  return {
    limit,
    costPerStepK: totalCostEq / N / 1e3,
    cacheHitPct: (100 * totalRead) / (totalRead + totalUncached),
  };
}

function buildFig1Svg() {
  const W = 960;
  const H = 540;
  const pad = { top: 88, right: 86, bottom: 84, left: 78 };
  const plotW = W - pad.left - pad.right; // 796
  const plotH = H - pad.top - pad.bottom; // 368

  const minL = 24139;
  const maxL = 260000;
  const xOf = (L) => pad.left + ((Math.log10(L) - Math.log10(minL)) / (Math.log10(maxL) - Math.log10(minL))) * plotW;
  const maxCost = 26;
  const yCost = (c) => pad.top + plotH - (Math.min(c, maxCost) / maxCost) * plotH;
  const yHit = (pct) => pad.top + plotH - (pct / 100) * plotH;

  const sampleLimits = [
    24139, 26500, 29000, 32000, 36000, 40000, 45000, 51100, 55000, 60000, 70000,
    80000, 90000, 105000, 120000, 140000, 160000, 180000, 200000, 215000, 235000, 260000,
  ];
  const pts = sampleLimits.map((L) => ({
    L,
    flat: simulateHorizon({ limit: L, cliffMult: 1.0 }),
    cliff: simulateHorizon({ limit: L, cliffMult: 2.0 }),
  }));

  const pathFlat = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.L).toFixed(1)},${yCost(p.flat.costPerStepK).toFixed(1)}`).join(" ");
  const pathCliff = pts
    .filter((p) => p.L >= 180000)
    .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.L).toFixed(1)},${yCost(p.cliff.costPerStepK).toFixed(1)}`)
    .join(" ");
  const pathHit = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.L).toFixed(1)},${yHit(p.flat.cacheHitPct).toFixed(1)}`).join(" ");

  const xTicks = [
    { L: 24139, label: "24k", sub: "(K=1)" },
    { L: 32000, label: "32k" },
    { L: 51100, label: "51.1k", sub: "(EOQ L*)" },
    { L: 60000, label: "60k", sub: "(Default)" },
    { L: 90000, label: "90k", sub: "(Hard)" },
    { L: 140000, label: "140k" },
    { L: 200000, label: "200k", sub: "(2× Cliff)" },
    { L: 260000, label: "260k", sub: "(/compact)" },
  ];

  const yCostTicks = [0, 5, 10, 15, 20, 25];
  const yHitTicks = [0, 25, 50, 75, 100];

  const pt60 = pts.find((p) => p.L === 60000);
  const pt51 = pts.find((p) => p.L === 51100);
  const pt260 = pts.find((p) => p.L === 260000);
  const pt24 = pts.find((p) => p.L === 24139);

  const sweetX1 = xOf(50000);
  const sweetX2 = xOf(90000);
  const cliffX = xOf(200000);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="EOQ U-Curve Cost vs KV-Cache Hit Rate Scissors">
  <defs>
    <style>
      .title { font: 700 17.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #0f172a; }
      .subtitle { font: 400 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #475569; }
      .axis-title { font: 600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #1e293b; }
      .tick { font: 500 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; fill: #475569; }
      .tick-sub { font: 400 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #64748b; }
      .callout-b { font: 700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #0f172a; }
      .callout { font: 500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #334155; }
      .eq { font: 600 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; fill: #1e3a8a; }
      .legend { font: 600 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #1e293b; }
    </style>
  </defs>

  <rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff" />

  <!-- Title & Subtitle -->
  <text x="${pad.left}" y="30" class="title">Figure 1. The KV-Cache vs. Cost Scissors (EOQ Context-Rollover Law, N = 500 Steps)</text>
  <text x="${pad.left}" y="49" class="subtitle">Empirical production parameters: P = P₀ + B = 22k tok, g = 2,139 tok/step (3,241 steps), α = 0.10 (90% cache discount), β = 1.00.</text>

  <!-- Legend Strip -->
  <g transform="translate(${pad.left}, 68)">
    <line x1="0" y1="0" x2="22" y2="0" stroke="#1e3a8a" stroke-width="3.2" />
    <text x="28" y="4" class="legend">Flat Cost / Step (No 200k Cliff)</text>

    <line x1="252" y1="0" x2="274" y2="0" stroke="#dc2626" stroke-width="2.8" stroke-dasharray="5 3" />
    <text x="280" y="4" class="legend">2× ≥200k Cliff Cost / Step</text>

    <line x1="472" y1="0" x2="494" y2="0" stroke="#0d9488" stroke-width="2.5" stroke-dasharray="7 4" />
    <text x="500" y="4" class="legend" fill="#0f766e">KV-Cache Hit Rate % (Right Axis)</text>
  </g>

  <!-- EOQ Sweet Spot Band (50k - 90k), label cleanly placed in open bottom area -->
  <rect x="${sweetX1.toFixed(1)}" y="${pad.top}" width="${(sweetX2 - sweetX1).toFixed(1)}" height="${plotH}" fill="#ecfdf5" stroke="#a7f3d0" stroke-width="1" />
  <text x="${((sweetX1 + sweetX2) / 2).toFixed(1)}" y="${(pad.top + plotH - 14).toFixed(1)}" text-anchor="middle" font-family="-apple-system, sans-serif" font-size="11" font-weight="700" fill="#047857">EOQ Sweet Spot (50k–90k)</text>

  <!-- >=200k Cliff Band -->
  <rect x="${cliffX.toFixed(1)}" y="${pad.top}" width="${(pad.left + plotW - cliffX).toFixed(1)}" height="${plotH}" fill="#fef2f2" />
  <line x1="${cliffX.toFixed(1)}" y1="${pad.top}" x2="${cliffX.toFixed(1)}" y2="${pad.top + plotH}" stroke="#ef4444" stroke-width="1.2" stroke-dasharray="4 4" />
  <text x="${(cliffX + 6).toFixed(1)}" y="${(pad.top + plotH - 14).toFixed(1)}" font-family="-apple-system, sans-serif" font-size="10.5" font-weight="700" fill="#b91c1c">≥200k 2× Cliff</text>

  <!-- Horizontal Gridlines (Left Y: Cost) -->
  ${yCostTicks
    .map((v) => {
      const y = yCost(v).toFixed(1);
      return `<line x1="${pad.left}" y1="${y}" x2="${pad.left + plotW}" y2="${y}" stroke="#e2e8f0" stroke-width="1" />
  <text x="${pad.left - 10}" y="${(+y + 4).toFixed(1)}" text-anchor="end" class="tick">${v}k</text>`;
    })
    .join("\n  ")}

  <!-- Right Y Ticks (KV-Cache Hit %) -->
  ${yHitTicks
    .map((v) => {
      const y = yHit(v).toFixed(1);
      return `<line x1="${pad.left + plotW}" y1="${y}" x2="${pad.left + plotW + 5}" y2="${y}" stroke="#0f766e" stroke-width="1.2" />
  <text x="${pad.left + plotW + 10}" y="${(+y + 4).toFixed(1)}" text-anchor="start" class="tick" fill="#0f766e">${v}%</text>`;
    })
    .join("\n  ")}

  <!-- Axes Frame -->
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#334155" stroke-width="1.5" />
  <line x1="${pad.left + plotW}" y1="${pad.top}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#0f766e" stroke-width="1.5" />
  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#334155" stroke-width="1.5" />

  <!-- X Ticks -->
  ${xTicks
    .map((t) => {
      const x = xOf(t.L).toFixed(1);
      return `<line x1="${x}" y1="${pad.top + plotH}" x2="${x}" y2="${pad.top + plotH + 6}" stroke="#334155" stroke-width="1.2" />
  <text x="${x}" y="${pad.top + plotH + 21}" text-anchor="middle" class="tick">${t.label}</text>${
        t.sub ? `\n  <text x="${x}" y="${pad.top + plotH + 34}" text-anchor="middle" class="tick-sub">${t.sub}</text>` : ""
      }`;
    })
    .join("\n  ")}

  <!-- Axis Titles -->
  <text x="${pad.left + plotW / 2}" y="${H - 18}" text-anchor="middle" class="axis-title">Rollover Threshold Limit L (tokens, log scale)</text>
  <text x="22" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 22 ${pad.top + plotH / 2})" class="axis-title" fill="#1e3a8a">Mean Effective Input Cost / Step (k eq-tok)</text>
  <text x="${W - 20}" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(90 ${W - 20} ${pad.top + plotH / 2})" class="axis-title" fill="#0f766e">KV-Cache Hit Rate (%)</text>

  <!-- Curves -->
  <path d="${pathHit}" fill="none" stroke="#0d9488" stroke-width="2.5" stroke-dasharray="7 4" />
  <path d="${pathCliff}" fill="none" stroke="#dc2626" stroke-width="2.8" stroke-dasharray="5 3" />
  <path d="${pathFlat}" fill="none" stroke="#1e3a8a" stroke-width="3.2" />

  <!-- Highlight Markers -->
  <circle cx="${xOf(pt24.L).toFixed(1)}" cy="${yCost(pt24.flat.costPerStepK).toFixed(1)}" r="5" fill="#1e3a8a" stroke="#ffffff" stroke-width="1.5" />
  <circle cx="${xOf(pt24.L).toFixed(1)}" cy="${yHit(pt24.flat.cacheHitPct).toFixed(1)}" r="4.5" fill="#0d9488" stroke="#ffffff" stroke-width="1.5" />
  <circle cx="${xOf(pt51.L).toFixed(1)}" cy="${yCost(pt51.flat.costPerStepK).toFixed(1)}" r="5.5" fill="#047857" stroke="#ffffff" stroke-width="1.5" />
  <circle cx="${xOf(pt60.L).toFixed(1)}" cy="${yCost(pt60.flat.costPerStepK).toFixed(1)}" r="6" fill="#1e3a8a" stroke="#ffffff" stroke-width="2" />
  <circle cx="${xOf(pt60.L).toFixed(1)}" cy="${yHit(pt60.flat.cacheHitPct).toFixed(1)}" r="5" fill="#0d9488" stroke="#ffffff" stroke-width="1.5" />
  <circle cx="${xOf(pt260.L).toFixed(1)}" cy="${yCost(pt260.flat.costPerStepK).toFixed(1)}" r="5.5" fill="#1e3a8a" stroke="#ffffff" stroke-width="1.5" />
  <circle cx="${xOf(pt260.L).toFixed(1)}" cy="${yCost(pt260.cliff.costPerStepK).toFixed(1)}" r="5.5" fill="#dc2626" stroke="#ffffff" stroke-width="1.5" />
  <circle cx="${xOf(pt260.L).toFixed(1)}" cy="${yHit(pt260.flat.cacheHitPct).toFixed(1)}" r="5" fill="#0d9488" stroke="#ffffff" stroke-width="1.5" />

  <!-- Callout 1: Left wall (cleanly tucked inside top-left whitespace) -->
  <rect x="${(pad.left + 16).toFixed(1)}" y="${(pad.top + 8).toFixed(1)}" width="174" height="40" rx="5" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />
  <text x="${(pad.left + 25).toFixed(1)}" y="${(pad.top + 25).toFixed(1)}" class="callout-b">Every-Step Reset (K = 1)</text>
  <text x="${(pad.left + 25).toFixed(1)}" y="${(pad.top + 40).toFixed(1)}" class="callout">0.0% hit · 24.14k/step</text>

  <!-- Callout 2: EOQ Formula Box (centered cleanly in mid-plot whitespace) -->
  <rect x="278" y="${(pad.top + 116).toFixed(1)}" width="286" height="58" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="290" y="${(pad.top + 135).toFixed(1)}" class="callout-b" fill="#1e3a8a">Closed-Form EOQ Rollover Law</text>
  <text x="290" y="${(pad.top + 151).toFixed(1)}" class="eq">L* = (P₀+B) + √[ 2(β−α)g(P₀+B) / α ]</text>
  <text x="290" y="${(pad.top + 166).toFixed(1)}" class="callout">60k: 92.0% hit · 7.25k/step (+1.5% of L*)</text>
  <line x1="${xOf(60000).toFixed(1)}" y1="${(pad.top + 174).toFixed(1)}" x2="${xOf(60000).toFixed(1)}" y2="${(yCost(pt60.flat.costPerStepK) - 8).toFixed(1)}" stroke="#1e3a8a" stroke-width="1.2" stroke-dasharray="3 2" />

  <!-- Callout 3: 260k Scissors Paradox (shifted left into clean open whitespace, zero curve overlap) -->
  <rect x="536" y="${(pad.top + 38).toFixed(1)}" width="232" height="62" rx="6" fill="#fff7ed" stroke="#fdba74" stroke-width="1.2" />
  <text x="547" y="${(pad.top + 56).toFixed(1)}" class="callout-b" fill="#9a3412">260k Passive /compact Paradox</text>
  <text x="547" y="${(pad.top + 72).toFixed(1)}" class="callout">KV-Cache Hit: 98.3% (looks great!)</text>
  <text x="547" y="${(pad.top + 88).toFixed(1)}" class="callout" fill="#b91c1c">Cost: 2.17× flat · 2.97× w/ cliff</text>
  <line x1="768" y1="${(pad.top + 66).toFixed(1)}" x2="${(xOf(260000) - 6).toFixed(1)}" y2="${yCost(pt260.cliff.costPerStepK).toFixed(1)}" stroke="#dc2626" stroke-width="1.3" stroke-dasharray="3 2" />
  <line x1="768" y1="${(pad.top + 86).toFixed(1)}" x2="${(xOf(260000) - 5).toFixed(1)}" y2="${(yCost(pt260.flat.costPerStepK) - 4).toFixed(1)}" stroke="#1e3a8a" stroke-width="1.2" stroke-dasharray="3 2" />
</svg>`;
}

function buildFig2Svg() {
  const W = 960;
  const H = 526;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Symmetrical Co-Evolution Architecture: SOP.md and Tedcub">
  <defs>
    <style>
      .title { font: 700 17px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #0f172a; }
      .subtitle { font: 400 11.8px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #475569; }
      .layer-hdr { font: 700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #0f172a; }
      .layer-tag { font: 600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #475569; }
      .box-t { font: 700 11.2px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #0f172a; }
      .box-d { font: 400 10.2px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #475569; }
      .flow-t { font: 700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
      .flow-d { font: 400 10.1px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: #334155; }
    </style>
  </defs>

  <rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff" />

  <text x="36" y="32" class="title">Figure 2. Symmetrical Co-Design: SOP.md (Long-Term Memory) × Tedcub (Reference Runtime)</text>
  <text x="36" y="51" class="subtitle">Four procedural-memory pillars in Git-native plain text operationalized by four runtime pillars — mutually hardened in production.</text>

  <!-- LAYER 1: SOP.md (4 Theory Pillars) -->
  <rect x="36" y="68" width="888" height="150" rx="10" fill="#f0fdf4" stroke="#10b981" stroke-width="1.8" />
  <text x="54" y="92" class="layer-hdr" fill="#065f46">Layer 1 · Procedural Long-Term Memory — SOP.md (v0.3.12 · MIT · Python CLI &amp; 7-Tool MCP)</text>
  <text x="906" y="92" text-anchor="end" class="layer-tag" fill="#047857">Git-Native Plain Text</text>

  <g transform="translate(54, 106)">
    <rect x="0" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#a7f3d0" stroke-width="1.2" />
    <text x="11" y="20" class="box-t">1. Storage–Topology Decoupling</text>
    <text x="11" y="38" class="box-d">• sop-workspace.yaml @mounts</text>
    <text x="11" y="54" class="box-d">• 4-line extends: Thin Anchors</text>
    <text x="11" y="70" class="box-d">• Intent-driven sparse activate</text>
    <text x="11" y="86" class="box-d">• Zero blind recursive scans</text>

    <rect x="217" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#a7f3d0" stroke-width="1.2" />
    <text x="228" y="20" class="box-t">2. Self-Evolving DAG &amp; Gates</text>
    <text x="228" y="38" class="box-d">• *.sop.md static contracts</text>
    <text x="228" y="54" class="box-d">• Many-to-many Field Notes ≤12</text>
    <text x="228" y="70" class="box-d">• gate: human_signoff boundaries</text>
    <text x="228" y="86" class="box-d">• Static DAG + sanitize CI checks</text>

    <rect x="434" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#a7f3d0" stroke-width="1.2" />
    <text x="445" y="20" class="box-t">3. Stigmergic trails.log</text>
    <text x="445" y="38" class="box-d">• Append-only + / − / x / ~ / !</text>
    <text x="445" y="54" class="box-d">• sᵢ · 2^(−Δt / Hᵢ) half-life decay</text>
    <text x="445" y="70" class="box-d">• Precedence: x &gt; ~ &gt; req</text>
    <text x="445" y="86" class="box-d">• Chronological + clears old x</text>

    <rect x="651" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#a7f3d0" stroke-width="1.2" />
    <text x="662" y="20" class="box-t">4. Resume &amp; Intent Guard</text>
    <text x="662" y="38" class="box-d">• run.yaml cross-day state bus</text>
    <text x="662" y="54" class="box-d">• Stale &gt;14d &amp; hot/cold archive</text>
    <text x="662" y="70" class="box-d">• evaluate_tool_guard (0% FPR)</text>
    <text x="662" y="86" class="box-d">• skip_target_only (&lt;20 µs)</text>
  </g>

  <!-- CO-EVOLUTION MIDDLE BRIDGE -->
  <!-- Left Downward Arrow (x=66) -->
  <line x1="66" y1="219" x2="66" y2="298" stroke="#047857" stroke-width="2.6" />
  <polygon points="66,308 59,295 73,295" fill="#047857" />
  <rect x="86" y="232" width="376" height="62" rx="6" fill="#ecfdf5" stroke="#6ee7b7" stroke-width="1.1" />
  <text x="100" y="251" class="flow-t" fill="#065f46">Theory Enables Bounded Long-Horizon Execution</text>
  <text x="100" y="267" class="flow-d">External memory shrinks Baton B (−30.4% EOQ cost floor), prevents</text>
  <text x="100" y="282" class="flow-d">amnesia (ΔN ≈ 0), and drives live [x] skip-and-continue guards</text>

  <!-- Right Upward Arrow (x=894) -->
  <line x1="894" y1="308" x2="894" y2="229" stroke="#1d4ed8" stroke-width="2.6" />
  <polygon points="894,219 887,232 901,232" fill="#1d4ed8" />
  <rect x="498" y="232" width="376" height="62" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.1" />
  <text x="512" y="251" class="flow-t" fill="#1e3a8a">Runtime Traces &amp; Writeback Harden Protocol</text>
  <text x="512" y="267" class="flow-d">Live trail/Field-Note writeback + 4 protocol fixes (v0.3.10–0.3.12):</text>
  <text x="512" y="282" class="flow-d">stopword guard, run MCPs, intent [x] guard, 14d zombie-run hints</text>

  <!-- LAYER 2: Tedcub (4 Runtime Pillars) -->
  <rect x="36" y="310" width="888" height="186" rx="10" fill="#eff6ff" stroke="#3b82f6" stroke-width="1.8" />
  <text x="54" y="334" class="layer-hdr" fill="#1e3a8a">Layer 2 · Reference Desktop Runtime — Tedcub (v0.1.26 · MIT · SQLite + Black-Box CLIs / API)</text>
  <text x="906" y="334" text-anchor="end" class="layer-tag" fill="#1d4ed8">agy · claude · codex · API</text>

  <g transform="translate(54, 348)">
    <rect x="0" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#bfdbfe" stroke-width="1.2" />
    <text x="11" y="20" class="box-t">A. Lossless Memory &amp; Baton</text>
    <text x="11" y="38" class="box-d">• 100% verbatim SQLite vault</text>
    <text x="11" y="54" class="box-d">• Cross-room hot-context focus</text>
    <text x="11" y="70" class="box-d">• &lt;5 ms Baton (20/20 patched)</text>
    <text x="11" y="86" class="box-d">• On-demand search (0 ambient)</text>

    <rect x="217" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#bfdbfe" stroke-width="1.2" />
    <text x="228" y="20" class="box-t">B. Stigmergic Feedback Loop</text>
    <text x="228" y="38" class="box-d">• Tail-injected live trails.log</text>
    <text x="228" y="54" class="box-d">• Same-session [x] auto-skip</text>
    <text x="228" y="70" class="box-d">• Runtime trail / backprop writes</text>
    <text x="228" y="86" class="box-d">• Cross-room instant immunity</text>

    <rect x="434" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#bfdbfe" stroke-width="1.2" />
    <text x="445" y="20" class="box-t">C. DAG Squads &amp; Governance</text>
    <text x="445" y="38" class="box-d">• Isolated specialist sub-rooms</text>
    <text x="445" y="54" class="box-d">• Parallel DAG waves (dependsOn)</text>
    <text x="445" y="70" class="box-d">• 200-word receipts (cap output)</text>
    <text x="445" y="86" class="box-d">• Default readonly + sudo/user</text>

    <rect x="651" y="0" width="201" height="96" rx="6" fill="#ffffff" stroke="#bfdbfe" stroke-width="1.2" />
    <text x="662" y="20" class="box-t">D. Black-Box EOQ Engine</text>
    <text x="662" y="38" class="box-d">• Byte-frozen Pos-0 (88.4% hit)</text>
    <text x="662" y="54" class="box-d">• CLI norm (98.0% → 3.9% misfire)</text>
    <text x="662" y="70" class="box-d">• In-turn CLI rotate / API fold</text>
    <text x="662" y="86" class="box-d">• Lazy tool tiers (−83.5% chat)</text>

    <rect x="0" y="108" width="852" height="24" rx="5" fill="#dbeafe" />
    <text x="426" y="124" text-anchor="middle" font-family="-apple-system, sans-serif" font-size="10.8" font-weight="600" fill="#1e3a8a">
      Operating Point: 60k Soft / 90k Hard EOQ Rollover (0% ≥200k Cliff · 2.17×–2.97× vs 260k) · Zero Destructive /compact
    </text>
  </g>
</svg>`;
}

const fig1Path = path.join(outDir, "fig1_eoq_ucurve_scissors.svg");
const fig2Path = path.join(outDir, "fig2_coevolution_architecture.svg");
fs.writeFileSync(fig1Path, buildFig1Svg(), "utf8");
fs.writeFileSync(fig2Path, buildFig2Svg(), "utf8");
console.log("Generated:", fig1Path);
console.log("Generated:", fig2Path);
