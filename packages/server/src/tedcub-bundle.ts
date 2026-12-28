import crypto from "node:crypto";

/**
 * Tedcub Hub & Portable `.tedcub` Bundle Format (NS-5).
 * Packages Persona + SOP + Workflow + Skills + Security Capabilities with SHA-256 integrity.
 */
export interface TedcubBundleV1 {
  schema: "tedcub-bundle-v1";
  id: string;
  name: string;
  version: string;
  author: string;
  category: "engineering" | "automation" | "security" | "research" | "content" | "ops";
  description: string;
  tags: string[];
  capabilities: {
    requiresShell?: boolean;
    requiresBrowser?: boolean;
    requiresNetwork?: boolean;
    requiresMultiAccount?: boolean;
  };
  payload: {
    sopMarkdown?: string;
    workflow?: {
      name: string;
      description?: string;
      nodes: Array<Record<string, unknown>>;
      edges: Array<Record<string, unknown>>;
    };
    skills?: Array<{ id: string; name: string; content: string }>;
  };
  exportedAt: string;
  integrity: {
    algorithm: "sha256";
    sha256: string;
  };
}

function canonicalBundlePayload(bundle: Omit<TedcubBundleV1, "integrity">): string {
  return JSON.stringify({
    schema: bundle.schema,
    id: bundle.id,
    name: bundle.name,
    version: bundle.version,
    author: bundle.author,
    category: bundle.category,
    description: bundle.description,
    tags: bundle.tags,
    capabilities: bundle.capabilities,
    payload: bundle.payload,
    exportedAt: bundle.exportedAt,
  });
}

export function createTedcubBundle(
  input: Omit<TedcubBundleV1, "schema" | "exportedAt" | "integrity"> & { exportedAt?: string },
): TedcubBundleV1 {
  const base: Omit<TedcubBundleV1, "integrity"> = {
    schema: "tedcub-bundle-v1",
    ...input,
    exportedAt: input.exportedAt || new Date().toISOString(),
  };
  const sha256 = crypto.createHash("sha256").update(canonicalBundlePayload(base)).digest("hex");
  return {
    ...base,
    integrity: { algorithm: "sha256", sha256 },
  };
}

export function verifyTedcubBundle(raw: unknown): {
  ok: boolean;
  bundle?: TedcubBundleV1;
  errors: string[];
  highRiskCapabilities: string[];
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { ok: false, errors: ["Bundle must be a JSON object"], highRiskCapabilities: [] };
  }
  const b = raw as Partial<TedcubBundleV1>;
  if (b.schema !== "tedcub-bundle-v1") errors.push("Unsupported schema (expected tedcub-bundle-v1)");
  if (typeof b.id !== "string" || !b.id.trim()) errors.push("Missing bundle id");
  if (typeof b.name !== "string" || !b.name.trim()) errors.push("Missing bundle name");
  if (typeof b.version !== "string" || !b.version.trim()) errors.push("Missing bundle version");
  if (!b.payload || typeof b.payload !== "object") errors.push("Missing payload object");
  if (!b.integrity || b.integrity.algorithm !== "sha256" || typeof b.integrity.sha256 !== "string") {
    errors.push("Missing SHA-256 integrity signature");
  }

  if (errors.length > 0) {
    return { ok: false, errors, highRiskCapabilities: [] };
  }

  const { integrity, ...rest } = b as TedcubBundleV1;
  const computed = crypto.createHash("sha256").update(canonicalBundlePayload(rest)).digest("hex");
  if (computed !== integrity.sha256) {
    return {
      ok: false,
      errors: ["SHA-256 integrity mismatch — bundle may have been tampered with"],
      highRiskCapabilities: [],
    };
  }

  const highRiskCapabilities: string[] = [];
  if (b.capabilities?.requiresShell) highRiskCapabilities.push("shell");
  if (b.capabilities?.requiresBrowser) highRiskCapabilities.push("browser");
  if (b.capabilities?.requiresMultiAccount) highRiskCapabilities.push("multi-account");

  return {
    ok: true,
    bundle: b as TedcubBundleV1,
    errors: [],
    highRiskCapabilities,
  };
}

export function getBuiltinHubCatalog(): TedcubBundleV1[] {
  return [
    createTedcubBundle({
      id: "hub-fullstack-release-guardian",
      name: "Fullstack Release Guardian",
      version: "1.0.0",
      author: "Tedcub Official",
      category: "engineering",
      description: "Runs static gates, typecheck, unit tests, builds, and generates a release changelog.",
      tags: ["ci", "release", "verification"],
      capabilities: { requiresShell: true },
      exportedAt: "2026-12-28T00:00:00.000Z",
      payload: {
        sopMarkdown: "# Release Guardian SOP\n1. Run verify:gate\n2. Run typecheck & tests\n3. Build artifacts\n4. Summarize diff.",
        skills: [
          {
            id: "release-gate",
            name: "Release Gate Checklist",
            content: "Always run `npm run verify:gate:full` and confirm 0 failures before tagging.",
          },
        ],
      },
    }),
    createTedcubBundle({
      id: "hub-self-healing-web-watcher",
      name: "Self-Healing Web Price & Status Watcher",
      version: "1.0.0",
      author: "Tedcub Official",
      category: "automation",
      description: "Monitors target web pages with multi-anchor self-healing selectors and alerts on changes.",
      tags: ["browser", "rpa", "self-healing"],
      capabilities: { requiresBrowser: true, requiresNetwork: true },
      exportedAt: "2026-12-28T00:00:00.000Z",
      payload: {
        sopMarkdown: "# Web Watcher SOP\n1. Open target URL\n2. Resolve multi-anchor selector\n3. Compare snapshot & report diff.",
      },
    }),
    createTedcubBundle({
      id: "hub-adversarial-security-auditor",
      name: "Adversarial Security & Boundary Auditor",
      version: "1.0.0",
      author: "Tedcub Official",
      category: "security",
      description: "3-role (Hunter / Skeptic / Referee) security and concurrency boundary review workflow.",
      tags: ["security", "audit", "adversarial"],
      capabilities: { requiresShell: false },
      exportedAt: "2026-12-28T00:00:00.000Z",
      payload: {
        sopMarkdown: "# Adversarial Audit SOP\n1. Scan auth/SSRF/injection\n2. Attempt falsification\n3. Produce verified report.",
      },
    }),
    createTedcubBundle({
      id: "hub-bilingual-research-synthesizer",
      name: "Bilingual Deep Research Synthesizer",
      version: "1.0.0",
      author: "Tedcub Official",
      category: "research",
      description: "Parallel web research + citation verification + executive EN/ZH battle report generator.",
      tags: ["research", "bilingual", "report"],
      capabilities: { requiresNetwork: true },
      exportedAt: "2026-12-28T00:00:00.000Z",
      payload: {
        sopMarkdown: "# Research SOP\n1. Gather primary sources\n2. Cross-verify facts\n3. Output executive brief with citations.",
      },
    }),
  ];
}
