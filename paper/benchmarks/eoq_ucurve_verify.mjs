#!/usr/bin/env node
/**
 * Reproducible Discrete Verification of the EOQ Context-Rollover Law.
 *
 * Models a multi-step agent session of N steps where:
 *  - P = P_0 + B is the frozen segment prefix + structured rollover baton (tokens)
 *  - g is the mean per-step context growth (tokens/step; empirical mean = 2,139 across 3,241 steps)
 *  - alpha is the cached input read multiplier (0.05 = 95% off, 0.10 = 90% off, 0.25 = 75% off)
 *  - beta is the cache-write / uncached input multiplier (1.00 standard, 1.25 cache-write surcharge)
 *  - cliffLimit (e.g. 200,000) & cliffMult (1.0 = flat pricing, 2.0 = 2x long-context pricing tier)
 *
 * Closed-form continuous optimum (flat pricing):
 *   K* = sqrt( 2 * (beta - alpha) * P / (alpha * g) )
 *   L* = P + g * K*
 */

function simulateHorizon({ N = 500, P = 22000, g = 2139, alpha = 0.10, beta = 1.00, limit = Infinity, cliffLimit = 200000, cliffMult = 1.0 }) {
  let windowTokens = 0;
  let totalCostEq = 0; // in equivalent base-input tokens
  let totalRead = 0;
  let totalUncached = 0;
  let rollovers = 0;
  let cliffSteps = 0;
  let maxWindow = 0;
  let stepsInSeg = 0;

  for (let step = 0; step < N; step++) {
    // Rollover check before step (when previous step crossed limit)
    if (stepsInSeg > 0 && windowTokens >= limit) {
      rollovers++;
      stepsInSeg = 0;
      windowTokens = 0;
    }

    let stepUncached = 0;
    let stepCached = 0;

    if (stepsInSeg === 0) {
      // Cold start of segment: pay prefix P + new turn delta g at beta
      stepUncached = P + g;
      stepCached = 0;
      windowTokens = P + g;
    } else {
      // Warm step: read previous window from KV cache at alpha, write new delta g at beta
      stepCached = windowTokens;
      stepUncached = g;
      windowTokens += g;
    }

    const tierMult = windowTokens >= cliffLimit ? cliffMult : 1.0;
    if (windowTokens >= cliffLimit) cliffSteps++;
    if (windowTokens > maxWindow) maxWindow = windowTokens;

    totalUncached += stepUncached;
    totalRead += stepCached;
    totalCostEq += tierMult * (beta * stepUncached + alpha * stepCached);
    stepsInSeg++;
  }

  return {
    limit,
    rollovers,
    maxWindow,
    cliffPct: +(100 * cliffSteps / N).toFixed(1),
    totalCostM: +(totalCostEq / 1e6).toFixed(3),
    costPerStepK: +(totalCostEq / N / 1e3).toFixed(2),
    cacheHitPct: +(100 * totalRead / (totalRead + totalUncached)).toFixed(1),
  };
}

function closedFormEOQ({ P = 22000, g = 2139, alpha = 0.10, beta = 1.00 }) {
  const kStar = Math.sqrt((2 * (beta - alpha) * P) / (alpha * g));
  const lStar = P + g * kStar;
  const cBarMin = ((beta - alpha) * P) / kStar + alpha * P + (beta - alpha / 2) * g + (alpha * g * kStar) / 2;
  return {
    kStar: +kStar.toFixed(2),
    lStar: Math.round(lStar),
    cBarMinK: +(cBarMin / 1e3).toFixed(2),
  };
}

console.log("=== 1. Closed-Form EOQ Optimum vs Discrete 500-Step Grid (Model-Agnostic Pricing Archetypes, NO 200k Cliff) ===");
const profiles = [
  { name: "Regime A: 75% cache discount (alpha=0.25, beta=1.00)", P: 22000, g: 2139, alpha: 0.25, beta: 1.00 },
  { name: "Regime B: 90% cache discount (alpha=0.10, beta=1.00)", P: 22000, g: 2139, alpha: 0.10, beta: 1.00 },
  { name: "Regime C: 90% cache discount + 1.25x write surcharge (alpha=0.10, beta=1.25)", P: 22000, g: 2139, alpha: 0.10, beta: 1.25 },
  { name: "Regime D: 95% cache discount (alpha=0.05, beta=1.00)", P: 22000, g: 2139, alpha: 0.05, beta: 1.00 },
  { name: "Regime E: 95% cache discount + heavy 30k prefix (P=30k, alpha=0.05, beta=1.00)", P: 30000, g: 2139, alpha: 0.05, beta: 1.00 },
];

for (const prof of profiles) {
  const eoq = closedFormEOQ(prof);
  let best = null;
  for (let L = prof.P + prof.g; L <= 250000; L += 1000) {
    const r = simulateHorizon({ ...prof, N: 500, limit: L, cliffMult: 1.0 });
    if (!best || r.totalCostM < best.totalCostM) best = r;
  }
  const naiveEveryTurn = simulateHorizon({ ...prof, N: 500, limit: 1, cliffMult: 1.0 });
  const passive260kFlat = simulateHorizon({ ...prof, N: 500, limit: 260000, cliffMult: 1.0 });
  const unboundedFlat = simulateHorizon({ ...prof, N: 500, limit: Infinity, cliffMult: 1.0 });
  const unboundedCliff = simulateHorizon({ ...prof, N: 500, limit: Infinity, cliffMult: 2.0 });
  const at60kFlat = simulateHorizon({ ...prof, N: 500, limit: 60000, cliffMult: 1.0 });
  const at60kCliff = simulateHorizon({ ...prof, N: 500, limit: 60000, cliffMult: 2.0 });
  const gapVsOptPct = (100 * (at60kFlat.totalCostM / best.totalCostM - 1)).toFixed(1);
  const ratio260kVs60k = (passive260kFlat.totalCostM / at60kFlat.totalCostM).toFixed(2);
  const saveFlatVsUnbounded = (100 * (1 - at60kFlat.totalCostM / unboundedFlat.totalCostM)).toFixed(1);
  const saveCliffVsUnbounded = (100 * (1 - at60kCliff.totalCostM / unboundedCliff.totalCostM)).toFixed(1);
  const saveVsEveryTurn = (100 * (1 - at60kFlat.totalCostM / naiveEveryTurn.totalCostM)).toFixed(1);

  console.log(`\n[${prof.name}]`);
  console.log(`  Analytical EOQ: K*=${eoq.kStar} steps, L*=${eoq.lStar.toLocaleString()} tok, min=${eoq.cBarMinK}k/step`);
  console.log(`  Discrete Opt  : L=${best.limit.toLocaleString()} tok, cost=${best.totalCostM}M (${best.costPerStepK}k/step, cache=${best.cacheHitPct}%)`);
  console.log(`  At L=60k      : cost=${at60kFlat.totalCostM}M (${at60kFlat.costPerStepK}k/step, cache=${at60kFlat.cacheHitPct}%, +${gapVsOptPct}% vs discrete opt)`);
  console.log(`  vs 260k flat  : ${passive260kFlat.totalCostM}M (${ratio260kVs60k}x cost of L=60k)`);
  console.log(`  vs K=1 misfire: ${naiveEveryTurn.totalCostM}M -> L=60k saves ${saveVsEveryTurn}%`);
  console.log(`  vs Unbounded (NO cliff) : ${unboundedFlat.totalCostM}M (cache=${unboundedFlat.cacheHitPct}%) -> L=60k saves ${saveFlatVsUnbounded}%`);
  console.log(`  vs Unbounded (2x >=200k): ${unboundedCliff.totalCostM}M (${unboundedCliff.cliffPct}% cliff) -> L=60k saves ${saveCliffVsUnbounded}%`);
}

console.log("\n=== 2. Full U-Curve Sweep (P=22k, g=2139, alpha=0.10, beta=1.00, N=500 steps) ===");
const sweepLimits = [24139, 32000, 45000, 51100, 60000, 75000, 90000, 120000, 180000, 260000, Infinity];
console.log("| Limit L | Rollovers | Cache Hit % | Flat Cost (M eq) | Flat / Step | 2x Cliff Cost (M eq) | >=200k Steps |");
console.log("| :--- | :---: | :---: | :---: | :---: | :---: | :---: |");
for (const L of sweepLimits) {
  const flat = simulateHorizon({ N: 500, P: 22000, g: 2139, alpha: 0.10, beta: 1.00, limit: L, cliffMult: 1.0 });
  const cliff = simulateHorizon({ N: 500, P: 22000, g: 2139, alpha: 0.10, beta: 1.00, limit: L, cliffMult: 2.0 });
  const label = L === Infinity ? "Unbounded" : L === 24139 ? "Every-Step (K=1)" : `${(L / 1000).toFixed(L % 1000 === 0 ? 0 : 1)}k`;
  console.log(`| ${label} | ${flat.rollovers} | ${flat.cacheHitPct}% | ${flat.totalCostM}M | ${flat.costPerStepK}k | ${cliff.totalCostM}M | ${cliff.cliffPct}% |`);
}

console.log("\n=== 3. Externalization Leverage: Baton Size B Sensitivity (P_0=18k, g=2139, alpha=0.10) ===");
for (const B of [1500, 4000, 10000, 20000]) {
  const eoq = closedFormEOQ({ P: 18000 + B, g: 2139, alpha: 0.10, beta: 1.00 });
  console.log(`  Baton B=${B.toLocaleString()} tok (P=${(18000+B).toLocaleString()}) -> L*=${eoq.lStar.toLocaleString()} tok, min cost=${eoq.cBarMinK}k/step`);
}
