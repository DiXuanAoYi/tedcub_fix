# Procedural Long-Term Memory Meets Bounded Context Economics: Co-Designing `SOP.md` and `Tedcub` (and Why 98% KV-Cache Hit Rate Still Bleeds Money)

**Author**: Hooosberg (`hooosberg`)  
**Date**: December 2026  
**Open-Source Repositories**: [`github.com/hooosberg/SOP.md`](https://github.com/hooosberg/SOP.md) (`v0.3.12`, MIT, Software DOI [`10.5281/zenodo.24857581`](https://doi.org/10.5281/zenodo.24857581)) · [`github.com/hooosberg/tedcub`](https://github.com/hooosberg/tedcub) (`v0.1.26`, MIT)  
**Report DOI (Zenodo)**: [`10.5281/zenodo.25184179`](https://doi.org/10.5281/zenodo.25184179) (Concept DOI · resolves to v3.1 [`10.5281/zenodo.25184180`](https://doi.org/10.5281/zenodo.25184180))  
**Status**: Release Candidate v3.1 (Fact-Checked & Logically Audited Symmetrical Protocol × Runtime Report — 2026-12-14)

---

## Abstract

Long-horizon AI agents fail along two tightly coupled axes: **memory decay** (forgetting multi-day procedures, human approval gates, and prior operational pitfalls across sessions and projects) and **context-cost explosion** (watching token bills and latency compound quadratically as sessions stretch across hundreds of tool calls). Most agent tooling treats these axes in isolation—memory frameworks store episodic chat transcripts or semantic fact graphs, while context-engineering guides optimize single-window KV-cache hit rates.

This report documents the symmetrical co-design of two open-source MIT projects built to solve both axes together: **`SOP.md`**, a Git-native plain-text specification for **procedural long-term memory and bounded routing**, and **`Tedcub`**, a local-first multi-agent desktop chat OS built explicitly as `SOP.md`'s production reference runtime across heterogeneous black-box CLIs (`agy`, `claude`, `codex`, `opencode`) and direct APIs.

Running `SOP.md` inside `Tedcub` on real multi-day, multi-project workloads yielded three mutually reinforcing findings:

1. **Procedural Long-Term Memory Requires Separate Static Contracts and Decaying Outcome Trails**: Separating immutable procedures (`*.sop.md`, `@mounts`, `extends:`, `human_signoff`, bounded `Field Notes ≤ 12`) from optional checkpoints (`run.yaml`) and an append-only, half-life-decaying pitfall log (`trails.log`) keeps operational memory durable and compact without daemon sprawl. Pairing `trails.log` with action-intent boundary enforcement (`evaluate_tool_guard`) cuts guardrail false positives on benign local actions from **86.7% to 0.0%** (`N = 30`, `<20 µs` median) while enforcing per-item skip-not-abort semantics (`15/15`).
2. **A Reference Runtime Proves—and Hardens—the Memory Theory**: Implementing `SOP.md` inside `Tedcub` (lossless SQLite transcripts, cross-room `hot-context`, deterministic `<5 ms` rollover batons, isolated multi-agent DAG sub-rooms, and `readonly`/`workspace`/`full-auto` + `sudo`/`user` room access gates) operationalized the full write-back feedback loop over **10 days of intensive real-world co-development (2026-12-05 to 2026-12-14)**—exposing **four upstream protocol defects** that drove `SOP.md v0.3.10–v0.3.12`, alongside **two bilingual truncation bugs** in `Tedcub v0.1.26`'s own baton extractor caught and patched in our post-`v0.1.26` working tree during this audit (lifting 10-turn Turn-1 constraint recall from **0/10 to 10/10** at **+2 median tokens** and **`<1 ms`** latency).
3. **Bounded Context Economics (the EOQ Context-Rollover Law) Makes Long-Term Memory Economically Sustainable**: Across **3,241 real execution steps** ($g \approx 2{,}139$ tokens/step), we prove analytically and empirically that maximizing KV-cache hit rate is globally suboptimal over long horizons. Context rollover obeys an exact **Economic Order Quantity (EOQ) Law**:

$$K^* = \sqrt{\frac{2(\beta - \alpha)(P_0 + B)}{\alpha g}}, \qquad L^* = (P_0 + B) + \sqrt{\frac{2(\beta - \alpha)\, g\, (P_0 + B)}{\alpha}}$$

Even under **completely flat per-token pricing** (no 200k surcharge), passively holding a single session to `260k` tokens achieves a gleaming **98.3% KV-cache hit rate** yet costs **2.17× more** (**2.97× more** with a $\ge 200\text{k}$ 2× pricing cliff) than proactively rolling over at `60k` (**92.0%** hit rate). Crucially, proactive rollover only works without amnesia or re-discovery tax ($\Delta N \approx 0$) *because* `SOP.md` externalizes durable procedural memory outside the prompt—shrinking the rollover baton $B$ and lowering the analytical cost floor by **30.4%**.

---

## 1. The Dual Problem: Why Procedural Memory and Context Economics Must Be Co-Designed

Modern AI agent stacks already standardize **tool connectivity** (`MCP`), **stateless atomic capabilities** (`SKILL.md`), and **single-repository conventions** (`AGENTS.md` / `CLAUDE.md`). Meanwhile, agent memory systems focus overwhelmingly on **episodic recall** (vector-indexed past chat turns) or **semantic fact stores** (extracted user preferences and entity graphs).

When a solo developer or small engineering team runs **multi-day, cross-project operations**—software releases, multi-channel publishing, compliance checks, or multi-repo debugging—the real failure modes fall in the gap between those layers:

1. **Missing Procedural Long-Term Memory**: Neither chat RAG nor static repo instructions encode *how multi-step work moves across directories, which irreversible actions require human sign-off, where a paused run stopped yesterday, or which external target was permanently banned last week*. Agents repeat known mistakes, re-scan entire directory trees, or drift away from verified checklists.
2. **Unbounded Context Bloat & Destructive Compaction**: To compensate for weak external memory, users and clients keep stuffing everything into one giant conversation window until hitting 200k–300k tokens, then rely on lossy `/compact` summaries—simultaneously paying quadratic prompt-cache read bills and losing subtle early constraints.

This work started from the protocol side, not as a token-caching stunt: I first published **`SOP.md`** (`2026-12-05`) to define how durable procedural long-term memory should be structured in Git-native plain text, and four days later (`2026-12-09`) initialized **`Tedcub`**—a local-first desktop chat OS wrapping heterogeneous black-box CLIs (`agy`, `claude`, `codex`, `opencode`) and direct APIs—specifically to put `SOP.md` through heavy daily dogfooding across live multi-project workloads (`2026-12-09` through `2026-12-14`, `v0.0.1 → v0.1.26`).

That two-project loop produced a deeper architecture than either project could reach alone:
* **`SOP.md`** answers: *What should durable, self-evolving agent long-term memory look like on disk so any client can read, verify, and inherit it?*
* **`Tedcub`** answers: *How do you actually run that memory theory inside a fast, continuous multi-agent desktop workbench—and how do you keep hundreds of turns economically bounded without lossy `/compact`?*

---

## 2. The Theory Layer: `SOP.md`'s Four Pillars of Procedural Long-Term Memory

`SOP.md` (`v0.3.12`, RFC 2119 specification + JSON Schemas + zero-dependency Python 3.9+ stdlib CLI & 7-tool stdio MCP server) rests on four original design theses for long-term operational memory.

### 2.1 Storage–Topology Decoupling (`@mounts` & Thin `extends:` Anchors)
Traditional directory trees were designed for human browsing, not cross-project agent workflows. Instead of forcing teams to reorganize repositories into a monolithic folder, `sop-workspace.yaml` declares non-secret constants (`env`), maps logical aliases (`@alias/...`) to existing physical directories (`mounts`), and registers shared units (`registry` via `sop://...`). Any child project folder can drop a **4-line Thin Anchor** (`extends: "../hub/sop-workspace.yaml"`) to inherit parent `masters`, `registry`, `mounts`, and `trails.log` with zero duplication—giving agents immediate physical path anchors without blind recursive disk scans.

### 2.2 Many-to-Many Self-Evolving Procedural Graph (`*.sop.md` & `Field Notes`)
Every procedure is a plain-text Markdown file with validated YAML frontmatter (`kind: master | sub`), optional `inputs`/`outputs` dataflow slots (with `bind:` remapping), and a bounded **`## Field Notes`** section (**soft cap: ≤ 12 verified entries** tagged `[verified: YYYY-MM]`):
* **Backpropagation (`sop_backprop`)**: When an agent hits a reusable operational edge case, it appends a concise 1–3 line rule to the responsible shared Sub-SOP. Every Master SOP across every mounted project inherits that lesson automatically on its next activation.
* **Static DAG Verification**: `sop-md validate-graph` checks link integrity, acyclic DAG invariants, dataflow completeness, and pre-commit PII/path hygiene (`sanitize`) deterministically with zero LLM tokens.

### 2.3 Immutable Contracts × Time-Decaying Stigmergic Routing (`trails.log`)
A critical early insight of `SOP.md` is that **static workflow rules and live operational reliability have opposite lifecycles**. Editing transient rate limits or account bans directly into Markdown instructions pollutes Git history and quickly goes stale.

Inspired by biological stigmergy (time-decaying trail reinforcement and avoidance), `SOP.md` isolates live outcomes into an **append-only single-line log** (`trails.log`, written via atomic `O_APPEND` locking) using five unambiguous single-character symbols:

$$\text{format: } \texttt{YYYY-MM-DD | <sym> | <target\_id> | <note>}, \qquad W(\text{target}, t) = \sum_i s_i \cdot 2^{-(t - t_i)/H_i}$$

| Symbol | Operational Role | Weight $s_i$ / Half-Life $H_i$ | Read-Time Routing & Memory Semantics |
| :---: | :--- | :---: | :--- |
| **`+`** | Verified success | `+1.0` / `30 d` | Reinforces healthy targets; chronologically newer `+` clears prior `x` debt or `~` gates |
| **`-`** | Mild friction | `-0.6` / `45 d` | Temporarily suppresses degraded targets while $W \le -0.15$; recovers naturally over time |
| **`x`** | Hard inhibit (negative memory) | `-2.5` / `150 d` | Blocks automated routing across all sessions until superseded by verified `+`; prompts human re-check after 150d |
| **`~`** | Cooldown / precondition | `until:YYYY-MM-DD` / `req:<cond>` | Pauses target until expiry without erasing history; surfaces `[PRECONDITION GATE]` until `req:` is verified |
| **`!`** | Transient incident | `0.0` (no penalty) | Surfaces anti-bot / timeout / manual-form warnings without penalizing target reputation |

Read-time evaluation replays merged hub + local trails strictly in chronological `(date, seq)` order under deterministic precedence: **`x` > `~` > `req:` > friction > faded/stale > active**.

### 2.4 Explicit Accountability Gates, Cross-Session Checkpoints & Bounded Growth
* **Explicit Gates (`gate`)**: Every node declares `auto`, `checkpoint`, or `human_signoff` so irreversible steps (publishing, releases, billing, permanent `x` vetoes) halt cleanly for human authorization.
* **Optional Cross-Session State Bus (`run.yaml`)**: Single-session tasks incur zero state-file ceremony. Multi-day flows persist `stage`, `status`, `artifacts`, and `blockers` under `runs/<run_id>/run.yaml` (validated by `schema/sop-run.schema.json`), readable and updatable across different AI clients via `sop_init_run` / `sop_update_run`.
* **Hot/Cold Self-Compaction Without Daemons**: Completed runs archive into `runs/archive/` (skipped on routine startup); `trails.log` emits read-only compaction hints above `150` lines (always preserving active `x` vetoes); active unfinished runs idle for `> 14` days trigger zombie-run warnings (`ACTIVE_RUN_STALE_DAYS = 14`); and `sop_activate` performs **intent-driven sparse activation** so routine prompts load only the matched subgraph rather than dumping the entire workspace into context.

---

## 3. The Reference Runtime: How `Tedcub` Operationalizes `SOP.md` in Everyday Work

A specification on paper proves very little until it survives thousands of messy real turns. **Tedcub** (`v0.1.26`, MIT, native macOS & Windows WebView2 shell + local Node/SQLite core) was engineered as `SOP.md`'s full-stack reference implementation. Rather than being a single-purpose token-saving wrapper, Tedcub translates `SOP.md` into **four production runtime pillars**.

![Figure 2: Symmetrical Architecture — Procedural Long-Term Memory (SOP.md) × Reference Runtime (Tedcub)](./figures/fig2_coevolution_architecture.svg)

```text
+-----------------------------------------------------------------------------+
| LAYER 1 · PROTOCOL & PROCEDURAL LONG-TERM MEMORY (SOP.md v0.3.12 · Git)     |
|  [Storage Decoupling]  sop-workspace.yaml (@mounts, registry, extends:)     |
|  [Procedural Graph]    *.sop.md (gates, I/O contracts, <=12 Field Notes)    |
|  [Episodic Resume]     runs/<id>/run.yaml (cross-day bus, >14d stale hints) |
|  [Stigmergic Memory]   trails.log (+/-/x/~/! decay) + evaluate_tool_guard() |
+--------------------------------------+--------------------------------------+
                                       |  sparse activation, trail guards &
                                       |  runtime writeback (MCP / kernel)
                                       v
+-----------------------------------------------------------------------------+
| LAYER 2 · REFERENCE RUNTIME & MULTI-AGENT CHAT OS (Tedcub v0.1.26 · SQLite) |
|  Pillar A · Long-Term Memory : Lossless SQLite + hot-context + <5 ms Baton  |
|  Pillar B · Stigmergic Loop  : Live [x] skip-not-abort + trail/note write   |
|  Pillar C · Governance & DAG : Isolated squad sub-rooms + sudo/user auth      |
|  Pillar D · EOQ Context Eng. : Byte-frozen Pos-0 + 60k/90k rollover +       |
|                                dual-track CLI watermark + lazy tools (-83.5%)|
+-----------------------------------------------------------------------------+
```

### 3.1 Pillar A — Lossless Long-Term Memory & Cross-Room Continuity (Zero `/compact`)
Most AI clients force a painful trade-off: either run destructive `/compact` summarization mid-thread or start a blank chat and lose all context. Tedcub replaces `/compact` with a three-tier local memory hierarchy wired directly to `SOP.md`:
1. **Front-Stage Continuity & Lossless SQLite Vault**: The user always sees one unbroken conversation stored verbatim in local SQLite (`chat.db`). Nothing is ever lossily overwritten; older segments remain queryable on demand via `tedcub_search_chat_history` at zero ambient prompt cost.
2. **Cross-Room Shared Working Focus (`hot-context`)**: Active project paths, verified reusable scripts, and confirmed decisions propagate automatically across independent 1:1 and group rooms via a bounded, domain-isolated `hot-context` ledger (with multi-directory isolation, broad-container guards, and `hits <= 24` caps to prevent cross-project bleed), while `@partner` / `@group` mentions pull neighboring room state on demand.
3. **Deterministic `<5 ms` Rollover Baton (`summary.ts`)**: When a background model segment rotates, Tedcub synchronously extracts touched file paths, confirmed decisions, and verbatim bilingual negative user constraints in `<2 ms` (replacing `2.4–5.3 s` blocking LLM summaries). The structured anchor skeleton itself is only `~174` tokens; paired with a bounded sliding window of recent verbatim turns and active SOP pointers, the full handoff payload stays compact (`~1.5k–4k` tokens) while optional prose polishing runs asynchronously off the critical path.

### 3.2 Pillar B — Live Stigmergic Feedback Loop (Read Guardrails → Skip-Not-Abort → Write Back)
In Tedcub, `SOP.md` is not passive documentation read once at project setup—it is an active closed loop on every turn:
1. **Read-Time Guardrail Injection**: Active `[x]` hard vetoes, `[~]` cooldowns, and `[!]` precondition gates from the mounted `SOP.md` hub are injected cleanly into the turn tail (without mutating Position 0).
2. **Deterministic Tool-Boundary Enforcement (`SopKernel.guardToolCall`)**: Every outgoing tool call passes through `SOP.md v0.3.11`'s action-intent `evaluate_tool_guard()`. When an agent attempts to touch a hard-inhibited `[x]` target (e.g., posting to a banned endpoint), the harness blocks *only* that tool call with `{ allowed: false, action: "skip_target_only", abort_run: false }`, and automatically instructs the black-box CLI session to skip the blocked item and finish all remaining tasks inside the **same warm session**.
3. **Live Runtime Write-Back**: Whenever an agent discovers a new hard block, cooldown, reusable script, or operational pitfall during work, it writes directly back into the shared hub via `tedcub_append_trail`, `tedcub_sop_backprop`, `tedcub_register_asset`, and `tedcub_update_sop_state`—immediately immunizing every other room and future session.

### 3.3 Pillar C — Multi-Agent Orchestration & Accountability Governance
`SOP.md`'s static `gate` and multi-unit sequencing become enforceable desktop primitives inside Tedcub:
* **Isolated Multi-Agent DAG Sub-Rooms (`SquadPipelineRunner`)**: When a coordinator delegates work via `tedcub-squad`, each specialist runs in an isolated sub-room—protecting each role's KV-cache prefix, preventing cross-role context pollution, executing independent branches in parallel DAG waves (`dependsOn`), and returning compact 200-word structured handoff receipts (preventing high-multiplier output-token inflation).
* **Room Permission Presets & Cross-Room Access Tiers (`harness-auth` + `room-access.ts`)**: Fresh installs default to `readonly` (with per-room `readonly / workspace / full-auto` presets and capability-level `allow / ask / deny` rules beside the composer), while cross-room capabilities (dispatching work, reading peer rooms, waking schedules) are gated by a unified access layer (`room-access.ts`) separating human UI **Root** from agent tiers **`sudo` (Manager)**, **`user` (Employee, default)**, and **`guest`** (unidentified external MCP) across both MCP and direct tool surfaces.

### 3.4 Pillar D — Heterogeneous Black-Box Execution Harness
Unlike Manus (white-box cloud sandbox with decoding logits masking) or first-party IDE harnesses, Tedcub treats external CLIs (`agy`, `claude`, `codex`, `opencode`) as **strict black boxes**—zero edits to private vendor config folders, zero reliance on undocumented vendor session files:
1. **Byte-Frozen Prefix + Tail Dynamic State**: `buildWorkingContext()` freezes Position 0 (`systemPrompt`, baton, static hub mounts) byte-for-byte across the entire segment, while appending dynamic step progress, active trails, and an LRU-capped list of **≤ 12 core assets** (filtering temp/frame noise) at the turn tail.
2. **Dual-Track Watermark Normalizer (`rollover.ts`)**: A single capability bit (`usageSemantics: "per-step" | "turn-cumulative"`) divides black-box CLI cumulative totals by `steps = max(1, toolCount + 1)` (with a `cacheTok / toolCount` lower-bound check and Turn-1 anti-thrash protection below the `120k` emergency cap).
3. **Single-Source In-Turn Watermark Gate (`turn-watermark.ts`)**: Between-turn segmenters cannot stop a single 85–99-tool turn from ballooning past 250k mid-flight. One shared threshold (`computeEmergencyWatermark`) drives a streaming character gauge (`InTurnWatermark`, armed after $\ge 6$ completed tools) with two channel actuators: external black-box CLIs rotate cleanly at a safe tool boundary with a mid-turn baton; direct APIs monotonically fold the oldest tool outputs (`foldStaleToolResults`, keeping the 6 newest results while leaving SQLite untouched).
4. **3-Tier Lazy Tool Schemas**: Self-managed API channels load only `chat` (3 tools), `work` (13 tools), or `full` (20 tools)—cutting casual-chat tool schema overhead by **83.5%**.

---

## 4. The Economic Engine: Why Long-Term Memory Needs the EOQ Context-Rollover Law

Why devote an entire analytical section to prompt-cache economics inside a long-term memory report? Because **economic sustainability is the physical boundary condition of long-horizon memory**.

When I first dogfooded `Tedcub` + `SOP.md` on heavy daily work (`2026-12-09`–`11`), raw telemetry revealed a startling paradox. On a 550-tool-call production workload (45 turns across 4 rooms), Tedcub's segmented runs consumed **48%–57% fewer total tokens** (24.54M vs. 46.77M–57.63M) and **33%–37% less cliff-adjusted weighted cost** than comparable native single-session CLI runs—*even though* a pre-fix Turn-1 watermark bug was misfiring on **98.0%–98.5%** of turns, driving **cross-turn** KV-cache reuse to **0.0%**!

At first glance that looked impossible—until we separated **step-level** from **turn-level** reuse. Because those 45 production turns averaged **~12.3 tool calls per turn** (`552 / 45`), resetting at the end of every *turn* did **not** erase **within-turn** KV-cache reuse (`20.89M` cached reads vs. `3.15M` uncached input = **86.9%** within-turn cache reuse). Instead, the bug accidentally enforced an effective segment length of $K \approx 12\text{–}13$ steps (mean window `~40k`)—landing right near the mathematical cost trough while avoiding the $\ge 200\text{k}$ 2× cliff (`0%` vs. `32%–60%`). Where that Turn-1 bug *did* bleed badly was on short 0–2-tool turns ($K = 1\text{–}3$), where it paid full cold-start tax on every message, compounded by unthrottled multi-agent output verbosity (`499k` output tokens).

Formalizing why a `~40k` segmented window beat a `277k–364k` single session uncovered a general mathematical law that overturns a widely repeated heuristic in recent context-engineering guides.

### 4.1 The U-Curve Paradox & Derivation of the EOQ Context-Rollover Law

Inside a single segment, freezing Byte 0 to maximize KV-cache hit rate is unambiguously right. **Across a 500-step horizon, however, maximizing KV-cache hit rate is mathematically suboptimal.**

Even when prompt caching discounts reads to $\alpha = 0.10$ (90% off), every warm step $j$ still pays $\alpha$ times the *entire accumulated prefix* $(P_0 + B + j g)$. Over a segment of $K$ steps, cumulative cache reads grow quadratically ($\propto K^2$). Meanwhile, resetting a segment pays a fixed cold-start write penalty $(\beta - \alpha)(P_0 + B)$ once every $K$ steps ($\propto 1/K$).

Let $P = P_0 + B$ be the byte-frozen segment prefix plus structured rollover baton, $g$ be mean per-step context growth, $\alpha \in (0, 1)$ be the cached input read multiplier, and $\beta \ge 1$ be the uncached/cache-write input multiplier (e.g., $\beta = 1.00$ standard caching; $\beta = 1.25$ with a 25% cache-write surcharge).

**Explicit Modeling Scope**: This derivation models **input-token cost** across active multi-step bursts running inside the provider's prompt-cache TTL, holding per-step output volume and total step count $N$ constant. Two architectural coupling requirements follow immediately: (a) high-multiplier output tokens (typically 4×–8× input price) must be bounded separately (e.g., 200-word structured squad receipts in Section 3.3), and (b) rolling over at $L^*$ achieves its modeled savings only if post-reset re-discovery steps remain near zero ($\Delta N \approx 0$)—which is precisely what `SOP.md` externalized memory and Tedcub's deterministic hard-anchor baton guarantee.

Across a segment of $K$ steps under **completely flat per-token pricing (no 200k cliff)**:
* Step $0$ (cold start) costs $\beta(P + g)$.
* Step $j \in \{1, \dots, K-1\}$ (warm step) reads $(P + j g)$ from cache at rate $\alpha$ and writes $g$ new tokens at rate $\beta$.

Averaging across $K$ steps gives exact mean effective input cost per step:

$$\bar{c}(K) = \frac{(\beta - \alpha) P}{K} + \alpha P + \left(\beta - \frac{\alpha}{2}\right) g + \frac{\alpha g}{2} K$$

Setting $\frac{d\bar{c}}{dK} = 0$ yields a closed-form optimum isomorphic to Wilson's classic **Economic Order Quantity (EOQ)** formula:

$$K^* = \sqrt{\frac{2(\beta - \alpha) P}{\alpha g}}, \qquad L^* = P + g K^* = P + \sqrt{\frac{2(\beta - \alpha)\, g\, P}{\alpha}}$$

### 4.2 Discrete 500-Step Verification (Reproducible via `eoq_ucurve_verify.mjs`)

![Figure 1: The KV-Cache vs. Cost Scissors — EOQ U-Curve across 500 Steps](./figures/fig1_eoq_ucurve_scissors.svg)

Plugging in our empirical production mean ($g = 2{,}139$ tokens/step, measured across 3,241 execution steps from 5 local production agent sessions on the same host) and a realistic frozen prefix + full handoff bundle ($P = P_0 + B = 22{,}000$ tokens, e.g. $P_0 = 18\text{k}$ static system/SOP prefix + $B = 4\text{k}$ handoff bundle), sweeping rollover threshold $L$ over $N = 500$ steps yields a sharp **KV-Cache vs. Cost Scissors**:

| Rollover Limit $L$ | Rollovers ($N=500$) | Step-Level KV Hit Rate | Flat Cost (M eq-tok) | Flat Cost / Step | 2× Cliff Cost (M eq-tok) | Steps $\ge 200\text{k}$ |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Every-Step Reset ($K=1$, e.g. 0-tool misfire) | 499 | 0.0% | 12.069M | 24.14k | 12.069M | 0.0% |
| 32k | 99 | 77.0% | 4.363M | 8.73k | 4.363M | 0.0% |
| 45k | 45 | 88.0% | 3.612M | 7.22k | 3.612M | 0.0% |
| **51.1k (EOQ $L^*$)** | **35** | **90.2%** | **3.573M** | **7.15k** | **3.573M** | **0.0%** |
| **60k (Tedcub Default)** | **27** | **92.0%** | **3.627M** | **7.25k** | **3.627M** | **0.0%** |
| 90k (Tedcub Hard Cap) | 15 | 95.0% | 4.118M | 8.24k | 4.118M | 0.0% |
| 180k | 6 | 97.6% | 6.104M | 12.21k | 6.104M | 0.0% |
| **260k (Passive `/compact`)** | **4** | **98.3%** | **7.871M** | **15.74k** | **10.781M** | **23.2%** |
| **Unbounded** | **0** | **99.6%** | **28.873M** | **57.75k** | **56.639M** | **83.4%** |

### 4.3 Three Mathematical Links Locking `SOP.md` and `Tedcub` Together
1. **The 98.3% Cache-Hit Paradox**: At `260k` passive compaction, KV-cache hit rate is a gleaming **98.3%**, yet flat cost is **2.17× higher** than `60k` (**2.97× higher** with a $\ge 200\text{k}$ 2× cliff). An unbounded window hits **99.6%** cache reuse while burning **8.0×–15.6×** more money.
2. **Model-Agnostic Basin Stability**: Sweeping prompt-cache pricing archetypes independent of any vendor model version—75% cache discount ($\alpha=0.25,\beta=1.00 \Rightarrow L^*=38.8\text{k}$), 90% discount ($\alpha=0.10,\beta=1.00 \Rightarrow L^*=51.1\text{k}$), 90% discount with 1.25× write surcharge ($\alpha=0.10,\beta=1.25 \Rightarrow L^*=54.9\text{k}$), 95% discount ($\alpha=0.05,\beta=1.00 \Rightarrow L^*=64.3\text{k}$), and 95% discount with a heavy 30k prefix ($\Rightarrow L^*=79.4\text{k}$)—shows a remarkably flat trough. A single `60k` default sits within **0.2%–1.5%** of the discrete optimum across standard 90%–95% cache-discount tiers (and within **+12.9%** even at a 75% discount while still cutting flat cost by **2.74×** vs. 260k passive compaction).
3. **Why Externalized Procedural Memory (`SOP.md`) Directly Amplifies EOQ**: Because both $L^*$ and minimum per-step cost $\bar{c}(K^*)$ rise monotonically with handoff payload size $B$, keeping durable procedures, `@mounts`, and `trails.log` *outside* the prompt instead of stuffing 10k–20k prose `/compact` summaries into every rollover shrinks the full handoff bundle $B$ (the `~174`-token hard-anchor skeleton plus recent verbatim sliding window) from `20k` tokens down to `1.5k` tokens—dropping the theoretical cost floor from `9.66k` to `6.72k` per step (**-30.4%**) while preventing post-reset amnesia ($\Delta N \approx 0$).

---

## 5. Bidirectional Co-Evolution & Five-Tier Empirical Verification

### 5.1 Mutual Hardening: How Protocol and Runtime Forced Each Other to Evolve

| Direction | Concrete Defect Exposed in Production | Upstream Fix & Permanent Verification |
| :--- | :--- | :--- |
| **Tedcub $\rightarrow$ `SOP.md` (`v0.3.10`, Dec 9)** | Multi-turn sandbox stress tests exposed ~70% false Master SOP activation on generic terms (`project`, `file`, `check`); read-only `run.yaml` caused ad-hoc YAML drift | Added phrase cohesion, bilingual stopwords, `MIN_ACTIVATE_SCORE = 3` (`test_phrase_cohesion_prevents_generic_false_positives`), and atomic `sop_init_run` / `sop_update_run` MCP tools (7 tools total) |
| **Tedcub $\rightarrow$ `SOP.md` (`v0.3.11`, Dec 12)** | Raw JSON substring `[x]` matching false-blocked local `rg`, memory MCP queries & tests (86.7% FPR) and aborted whole multi-step runs | Built zero-dep action-intent `evaluate_tool_guard()` returning `skip_target_only` (`abort_run: false`); upgraded `SPEC.md` §8.3 & Claude Code hook |
| **Tedcub $\rightarrow$ `SOP.md` (`v0.3.12`, Dec 13)** | Unclosed `running` / `blocked` checkpoints lingered in `unfinished_runs` catalogs for weeks without staleness hints | Added `ACTIVE_RUN_STALE_DAYS = 14` across all `runs_dirs` with PyYAML date interop and symlink/permission `OSError` guards |
| **`SOP.md` $\rightarrow$ Tedcub (`v0.1.2–v0.1.26`, Dec 11–14)** | Dynamic `room.assets` (121 paths / 14k chars) at Pos 0 broke prefix cache; cumulative CLI token counts caused 98% Turn-1 false rollovers; sync LLM summaries froze UI `2.4–5.3 s` | Byte-froze Pos 0 (`87%–88.4%` KV recovery, `v0.1.2`), normalized CLI watermarks (`98.0% → 3.9%`), added in-turn watermark gate (`v0.1.21`) & `<5 ms` deterministic baton |
| **Report Audit $\rightarrow$ Tedcub (`post-v0.1.26` patch)** | Bilingual retention benchmark caught `userMsgs.slice(-6)` dropping Turn-1 rules on 10-turn segments (`0/10`) and missing English `. ` sentence split (`0/5` EN) | Patched in local working tree (`summary.ts`, queued for next release) to full-segment scan (`earliest 2 + latest 2` cap) + filename-safe English period split; lifted recall to **20/20 (100%)** with permanent regression test |

### 5.2 Five Evidence Tiers (Strict Scope Separation)

#### Tier 1 — Observational Production Telemetry (Normalized to 550 Tool Calls)
Comparing a real 4-room Tedcub production workflow (2026-12-09–11, 45 turns, 552 tool calls—measured *before* the Turn-1 watermark fix) against two comparable heavy native single-session CLI workflows on the same host, normalized to **550 tool calls**:

| Metric (Normalized to 550 Tool Calls) | Native CLI Run A (Frontier Tier) | Native CLI Run B (Standard Tier) | Tedcub Pre-Fix (Segmented, ~40k avg) |
| :--- | :---: | :---: | :---: |
| Mean Context Window (Peak) | 161,015 (277k) | 225,260 (364k) | ~40,417 (~61k) |
| Steps Hitting $\ge 200\text{k}$ (2× Cliff) | **32%** (102/323) | **60%** (146/245) | **0%** (0 hits) |
| Uncached Input Tokens | 2,015,106 | 1,555,668 | 3,148,217 *(Turn-1 bug tax)* |
| Cached Input Read Tokens | 55,423,305 | 45,070,744 | **20,893,067** (-54% to -62%) |
| Output Tokens | 195,322 | 147,680 | 499,468 *(pre-200-word receipt)* |
| Total Token Throughput | 57.63M | 46.77M | **24.54M** (-48% to -57%) |
| Weighted Cost-Equivalent$^\dagger$ | 12.26M | 11.50M | **7.73M** (**-33% to -37%**) |

*(Scope & Formula Note: Observational production case study across comparable heavy workloads rather than identical replayed prompts. $^\dagger$Weighted cost-equivalent uses the standard 4-bucket billing formula: `1× uncached input + 0.1× cached read + 5× output`, multiplied by `2×` on steps whose context window exceeds `200k`—e.g., for Tedcub with 0% cliff hits: `3.148M + 0.1×20.893M + 5×0.4995M = 7.735M`. Notice the honest decomposition: under strictly flat pricing without the 200k cliff, Native A = `8.53M`, Native B = `6.80M`, and pre-fix Tedcub = `7.73M`—because pre-fix Tedcub's unthrottled multi-agent output (`499k`, costing `2.50M` eq-tok) plus Turn-1 uncached input tax (`3.15M`) offset much of its `-54% to -62%` cached-read win. This exact breakdown motivated `v0.1.2`'s three targeted fixes: 200-word structured squad receipts to cut output tax, dual-track watermark normalization to eliminate short-turn cold starts, and byte-frozen Pos-0 prefixes.)*

#### Tier 2 — Reproducible Offline Protocol & Kernel Suites (Verified 2026-12-14)

| Suite & Command | Pre-Fix Baseline | Verified Result (`v0.1.26` / `v0.3.12`) |
| :--- | :--- | :--- |
| **`SOP.md` Conformance & Fuzz** (`python3 -m unittest discover -s tests`) | 216-line unscoped MCP payload; `x → +` residual score deadlock | **44 unit tests** (`~1.0–1.4s`; 43 passed + 1 optional `jsonschema`/`pyyaml` test skipped on pure-stdlib host, 44/44 in CI); includes **1,300-round** embedded fuzz/property suite (`500` YAML + `500` trails + `300` state-machine): **0 crashes**; **-58%** scoped MCP payload (`216→1` line, ~3.4 ms) |
| **51-Turn Real Trace Replay** (`npm run test:universal-opt`) | 50/51 (**98.0%**) false Turn-1 rollovers | Raw replay: **2/51 (3.9%)**; warm-growth sim: 14/51 (27.5%), **64.7%** cross-turn reuse, peak 146,694 (<200k), **~858k** cold tokens saved |
| **Prefix Freeze & 12-LRU Cap** (`npm run test:universal-opt`) | `room.assets` hit 121 paths (14k chars), mutating Pos 0 | 3 turns with mutating state + 6 temp paths: `systemPrompt` **100% byte-identical** (1,148 chars), `room.assets` **12/12** (0 temp noise) |
| **Baton Speed & Lazy Tools** (`npm run test:universal-opt`) | Sync LLM baton `2,436–5,280 ms`; all 20 tools loaded | Structured baton **`2 ms`** (>99.9% faster); `chat=3 / work=13 / full=20` (**-83.5%** chat schema size) |
| **In-Turn Watermark & Trails Guard** (`test:watermark` + `test:trails-guard`) | 85–99-tool single turns hit 250k; `[x]` aborted whole run | **4/4 watermark** + **7/7 trails-guard** tests passing (CLI baton rotation, lossless API folding, same-session skip-continue) |

#### Tier 3 — Controlled Live Prefix-Cache Recovery Trace (`N = 3` Turns, `verify-universal-live.ts`)
Running 3 consecutive 0-tool turns in an isolated sandbox against a live black-box ACP CLI session (standard tier) verifies that moving dynamic SOP/asset updates off Position 0 restores cross-turn KV caching inside Tedcub:

| Run & Turn | False Rollover? | Reused CLI Session? | Uncached Input | Cache Read | Cross-Turn Cache Hit | TTFT | End-to-End | `postTurnMs` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| *Historical Pre-Fix Mean (0-tool prod)* | *Yes (100%)* | *No* | *31,416* | *0* | ***0.0%*** | *~10–25 s* | *~15–30 s* | *2,436–5,280 ms* |
| Sandbox Turn 1 (Cold) | No | New | 21,651 | 0 | 0.0% | 7.25 s | 8.30 s | **3 ms** |
| Sandbox Turn 2 (Warm, vs. Turn 1) | No | Yes | **2,941 (-86.4%)** | 19,602 | **87.0%** | 5.12 s | 5.46 s (-34%) | **1 ms** |
| Sandbox Turn 3 (Warm, vs. Turn 1) | No | Yes | **2,679 (-87.6%)** | 20,494 | **88.4%** | **2.36 s (-67%)** | **2.77 s (-67%)** | **1 ms** |

*(Scope Clarification: All relative percentages in Turns 2–3 are measured strictly within the same controlled sandbox run against Turn 1—not against the italicized historical production row.)*

#### Tier 4 — Adversarial Action-Intent Guardrail Benchmark (`guardrail_precision_bench.py`, `N = 30`)
Testing `SOP.md v0.3.11`'s real `evaluate_tool_guard()` against naive JSON substring matching across **30 adversarial tool calls** (15 benign local inspections, `rg` searches, internal memory/SOP MCP queries, inline unit-test strings, and unrelated form fills vs. 15 genuine violations across browser URLs, `curl`/`wget`/`open`, CLI `--target`/`--endpoint` flags, inline `fetch()`/`requests`, and blocked file paths):

| Guardrail Implementation | TP / 15 | FP / 15 | Precision | Recall | False-Positive Rate | Median Latency | Skip-Not-Abort Enforced |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Naive JSON Substring Regex | 15 | **13** | 53.6% | 100.0% | **86.7%** | 2.2 µs | 0 / 15 |
| **`SOP.md v0.3.11` `evaluate_tool_guard`** | **15** | **0** | **100.0%** | **100.0%** | **0.0%** | **`~14–15 µs` (`<20 µs`)** | **15 / 15** |

#### Tier 5 — Bilingual Hard-Anchor Rollover Benchmark (`baton_retention_bench.mts`, `N = 20`)
Stress-testing Tedcub's deterministic `buildStructuredRolloverBaton()` against naive last-4-message truncation across **20 bilingual scenarios** (10 five-turn + 10 ten-turn segments, each placing a negative user constraint at Turn 1 and a file edit at Turn 2) caught **two real bugs** in `packages/harness-pi/src/summary.ts` (`v0.1.26`): `userMsgs.slice(-6)` dropped Turn-1 rules on 10-turn segments (`0/10`), and `.split(/[。\n！？!?]+/)` missed English periods (`0/5` EN). Patching both in our post-`v0.1.26` working tree (full-segment scan bounded to `earliest 2 + latest 2` + filename-safe English period split + `80` CJK / `120` ASCII caps, locked into `verify-universal-opt.ts` and queued for the next public OSS export) produced full closed-loop recall:

| Metric | Naive Last-4 Truncation | Tedcub `v0.1.26` (Released) | **Tedcub Patched (`post-v0.1.26`)** |
| :--- | :---: | :---: | :---: |
| Exact Modified File-Path Recall ($N=20$) | 0 / 20 (0%) | 20 / 20 (100%) | **20 / 20 (100%)** |
| Confirmed Decision Recall ($N=20$) | 0 / 20 (0%) | 20 / 20 (100%) | **20 / 20 (100%)** |
| Early Negative Constraint (5-turn seg, $N=10$) | 0 / 10 (0%) | 5 / 10 (50%) *(5/5 ZH, 0/5 EN)* | **10 / 10 (100%)** *(5/5 ZH, 5/5 EN)* |
| Early Negative Constraint (10-turn seg, $N=10$) | 0 / 10 (0%) | 0 / 10 (0%) *(dropped by `slice(-6)`)* | **10 / 10 (100%)** *(5/5 ZH, 5/5 EN)* |
| Median / P95 Generation Latency | 0.01 ms | 0.40 ms / 1.29 ms | **`~0.34–0.42 ms` / `~1.21–1.39 ms`** |
| Median / Max Anchor Skeleton Footprint | — | 172 / 180 tokens | **174 / 176 tokens** *(+2 med tok)* |

---

## 6. Positioning Against Contemporary Memory & Context Engineering Systems

| Dimension | Episodic / RAG Memory Frameworks | Manus Context Engineering | Anthropic Context Engineering | **`SOP.md` + `Tedcub` (This Work)** |
| :--- | :--- | :--- | :--- | :--- |
| **Memory Paradigm** | Episodic chat recall / static fact graphs | Ephemeral `todo.md` + task disk | Note-taking + `/compact` | **Procedural long-term memory (`*.sop.md` + `run.yaml` + decaying `trails.log`) + lossless SQLite** |
| **Horizon & Scope** | Cross-session conversational recall | Single-task cloud sandbox | General coding / single-repo loops | **Multi-day, cross-project local workbench (`@mounts`, `extends:`, `hot-context`)** |
| **Inference Control** | Model-agnostic API wrapper | White-box (decoding logits masking) | First-party model + harness | **Heterogeneous black-box CLIs + direct APIs** |
| **Cost Objective** | Retrieval top-$k$ token trim | Maximize single-window KV hit rate | Tool clearing + passive `/compact` | **EOQ U-curve rollover (`60k/90k`) + byte-frozen prefix + in-turn watermark** |
| **Governance & Guardrails** | Mostly prompt-level retrieval | Decoding-layer action mask | PreToolUse hooks + prompts | **Explicit `human_signoff` + semantic `evaluate_tool_guard` (`skip_target_only`) + `readonly`/`workspace`/`full-auto` & `sudo`/`user` auth** |

---

## 7. Explicit Limitations & Threats to Validity

1. **No Decoding-Layer Logits Masking**: Because Tedcub wraps external black-box CLIs and HTTP APIs, it cannot perform Manus-style per-token logits masking. Lazy tool schemas (`chat`/`work`/`full`) apply only at segment boundaries on self-managed API channels.
2. **Black-Box Watermark Approximation**: Dividing `turn-cumulative` CLI token counts by `(toolCount + 1)` estimates average rather than final-step window occupancy. While `InTurnWatermark` catches single-turn bursts via character streaming, extreme non-uniform tool outputs can still diverge from exact provider tokenization.
3. **EOQ Model Idealizations (Input-Only, Active TTL & Re-Hydration Tax)**: Section 4.1 models input-token cost over active multi-step bursts within the prompt-cache TTL while holding output volume and step count $N$ constant. Pausing past cache TTL incurs cold-start cost regardless of $L$; a poor baton forcing extra file re-reads ($\Delta N > 0$) or verbose multi-agent chatter inflating output tokens will reduce realized savings.
4. **Observational Macro-Telemetry, Short Calendar Horizon & Small Live `N`**: Both projects underwent intense real-world co-development over a 10-day sprint (`2026-12-05`–`14`) rather than multi-year longitudinal deployment, so 150-day decay curves remain analytically validated via state-machine property tests rather than multi-month field observation. Tier 1 compares comparable heavy production workflows rather than identical replayed prompts; Tier 3 (`N=3`) strictly verifies prefix-cache recovery; projected post-fix end-to-end savings on a fresh 550-tool-call run are analytically modeled via Section 4.2 rather than re-measured live.
5. **Heuristic Decay Defaults**: `trails.log` half-lives (`30d` / `45d` / `150d`) and weights (`+1.0` / `-0.6` / `-2.5`) are empirically tuned engineering defaults verified for state-machine safety invariants—not mathematically proven domain-wide optima.
6. **Plain-Text Trust Boundary**: `trails.log` assumes a Git-reviewed local workspace; untrusted web content must never autonomously append `x` vetoes without `human_signoff`.

---

## 8. Reproducibility

All three supplementary report benchmarks (`eoq_ucurve_verify.mjs`, `guardrail_precision_bench.py`, `baton_retention_bench.mts`) and the full `SOP.md` conformance/fuzz suite run locally with **zero external API keys**:

```bash
# 1. SOP.md protocol conformance, MCP & 1,300-round fuzz suite (44 tests)
git clone https://github.com/hooosberg/SOP.md.git && cd SOP.md
python3 -m unittest discover -s tests -v

# 2. Public Tedcub core typecheck & external-CLI compatibility verification
git clone https://github.com/hooosberg/tedcub.git && cd tedcub
npm install && npm run typecheck && npm run test:clis

# 3. Supplementary EOQ, Guardrail Precision & Baton Retention scripts (shipped in paper/benchmarks/)
node benchmarks/eoq_ucurve_verify.mjs
python3 benchmarks/guardrail_precision_bench.py
npx tsx benchmarks/baton_retention_bench.mts
```

*(Note on zero-PII export hygiene & patch state: Internal trace-replay suites `test:universal-opt`, `test:watermark`, `test:trails-guard`, and `test:summary` run inside the internal development workspace—verified passing 100% on 2026-12-14—and are excluded from the sanitized public `hooosberg/tedcub` export by `scripts/export-oss.mjs` because `test:universal-opt` replays host-local SQLite traces. Similarly, the empirical parameter `g = 2,139` tokens/step was measured from 5 host-local production sessions and is passed as an explicit input to `eoq_ucurve_verify.mjs`. The `summary.ts` bilingual truncation fix in Tier 5 is verified in the post-`v0.1.26` working tree and will ship in the next synced public OSS export so `hooosberg/tedcub` reproduces `20/20` directly.)*

---

## 9. Citation

```bibtex
@techreport{hooosberg2026soptedcub,
  author      = {Hooosberg},
  title       = {Procedural Long-Term Memory Meets Bounded Context Economics: Co-Designing SOP.md and Tedcub (v3.1)},
  year        = {2026},
  month       = dec,
  institution = {Independent Systems Research},
  publisher   = {Zenodo},
  doi         = {10.5281/zenodo.25184179},
  url         = {https://hooosberg.com/sop/report/}
}
```
