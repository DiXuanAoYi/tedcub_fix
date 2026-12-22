/**
 * Generic CLI argument parser for load-bench.
 * Zero external dependencies.
 */

export function parseArgs(argv) {
  let mode = "quick";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--mode" && argv[i + 1]) mode = argv[i + 1];
  }
  const isFull = mode === "full";
  const opts = {
    help: false,
    mode: isFull ? "full" : "quick",
    concurrency: isFull ? 24 : 12,
    durationSec: isFull ? 12 : 4,
    soakSec: isFull ? 20 : 0,
    spikeCount: isFull ? 16 : 8,
    mockDelayMs: 80,
    maxErrorRate: 0.01,
    maxReadP95Ms: isFull ? 1500 : 2000,
    maxNextStepsP95Ms: 6000,
    maxRssGrowthMb: 120,
    timeoutMs: 15_000,
    jsonPath: "",
    htmlPath: "",
    baselinePath: "",
    failOnRegression: false,
    maxRegressionPct: 20,
  };

  const numArg = (flag, val, min = 0) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < min) {
      throw new Error(`Invalid value for ${flag}: ${val}`);
    }
    return n;
  };

  const requireValue = (flag, next) => {
    if (next === undefined || next === "") {
      throw new Error(`Missing value for ${flag}`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--mode") {
      const val = requireValue(arg, argv[++i]);
      if (val !== "quick" && val !== "full") {
        throw new Error(`Invalid value for --mode: ${val} (expected quick or full)`);
      }
      opts.mode = val;
    } else if (arg === "--concurrency") {
      opts.concurrency = Math.max(2, Math.floor(numArg(arg, requireValue(arg, argv[++i]), 2)));
    } else if (arg === "--duration-sec") {
      opts.durationSec = Math.max(1, numArg(arg, requireValue(arg, argv[++i]), 1));
    } else if (arg === "--soak-sec") {
      opts.soakSec = Math.max(0, numArg(arg, requireValue(arg, argv[++i]), 0));
    } else if (arg === "--spike-count") {
      opts.spikeCount = Math.max(2, Math.floor(numArg(arg, requireValue(arg, argv[++i]), 2)));
    } else if (arg === "--mock-delay-ms") {
      opts.mockDelayMs = Math.max(0, numArg(arg, requireValue(arg, argv[++i]), 0));
    } else if (arg === "--max-rss-growth-mb") {
      opts.maxRssGrowthMb = Math.max(10, numArg(arg, requireValue(arg, argv[++i]), 10));
    } else if (arg === "--max-read-p95-ms") {
      opts.maxReadP95Ms = Math.max(50, numArg(arg, requireValue(arg, argv[++i]), 50));
    } else if (arg === "--max-next-steps-p95-ms") {
      opts.maxNextStepsP95Ms = Math.max(50, numArg(arg, requireValue(arg, argv[++i]), 50));
    } else if (arg === "--max-error-rate") {
      const rate = numArg(arg, requireValue(arg, argv[++i]), 0);
      if (rate > 1) throw new Error(`Invalid value for ${arg}: ${rate} (expected 0..1)`);
      opts.maxErrorRate = rate;
    } else if (arg === "--json") {
      opts.jsonPath = requireValue(arg, argv[++i]);
    } else if (arg === "--html") {
      opts.htmlPath = requireValue(arg, argv[++i]);
    } else if (arg === "--baseline") {
      opts.baselinePath = requireValue(arg, argv[++i]);
    } else if (arg === "--fail-on-regression") {
      opts.failOnRegression = true;
    } else if (arg === "--max-regression-pct") {
      opts.maxRegressionPct = numArg(arg, requireValue(arg, argv[++i]), 0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function formatHelp() {
  return `Tedcub Load Bench (zero external dependencies)

Usage:
  node scripts/load-bench.mjs [options]

Options:
  --mode <quick|full>           Preset load profile (default: quick)
  --concurrency <n>             Concurrent workers (min: 2)
  --duration-sec <n>            Sustained mixed load duration in seconds
  --soak-sec <n>                Soak RSS drift test duration in seconds (0 disables)
  --spike-count <n>             Fault-injection burst request count
  --mock-delay-ms <n>           Mock upstream artificial latency in ms
  --max-error-rate <0..1>       Max allowed error rate threshold (default: 0.01)
  --max-read-p95-ms <n>         Read API p95 latency gate in ms
  --max-next-steps-p95-ms <n>   Next-steps API p95 latency gate in ms
  --max-rss-growth-mb <n>       Max allowed soak RSS growth in MB
  --json <path>                 Save JSON report to path
  --baseline <path>             Compare results against a baseline JSON report
  --html <path>                 Save standalone offline HTML report to path
  --max-regression-pct <n>      Relative regression threshold % (default: 20)
  --fail-on-regression          Exit non-zero if baseline diff detects regressions
  -h, --help                    Show this help message
`;
}
