/**
 * Game-asset QA gate (100X 3D V4).
 * Pure TS scoring of the JSON report produced by Blender-side `tc_qa_audit`.
 * Lets the agent decide pass/fail per pipeline stage without eyeballing numbers.
 */

export type GamePlatform = "mobile" | "web" | "pc" | "console";
export type AssetRole = "prop" | "hero_character" | "environment_piece" | "weapon" | "vehicle";

export interface AssetBudget {
  maxTris: number;
  maxMaterials: number;
  maxTextureSize: number;
  /** Target texel density in px/m, +/- tolerance. */
  texelDensity: number;
  texelTolerance: number;
}

const BASE: Record<GamePlatform, AssetBudget> = {
  mobile: { maxTris: 5000, maxMaterials: 2, maxTextureSize: 1024, texelDensity: 5.12, texelTolerance: 0.35 },
  web: { maxTris: 15000, maxMaterials: 3, maxTextureSize: 2048, texelDensity: 5.12, texelTolerance: 0.35 },
  pc: { maxTris: 60000, maxMaterials: 4, maxTextureSize: 4096, texelDensity: 10.24, texelTolerance: 0.3 },
  console: { maxTris: 80000, maxMaterials: 4, maxTextureSize: 4096, texelDensity: 10.24, texelTolerance: 0.3 },
};

const ROLE_TRI_MULT: Record<AssetRole, number> = {
  prop: 0.25,
  environment_piece: 0.5,
  weapon: 0.6,
  vehicle: 1.5,
  hero_character: 1,
};

export function getAssetBudget(platform: GamePlatform, role: AssetRole): AssetBudget {
  const b = BASE[platform];
  return { ...b, maxTris: Math.round(b.maxTris * ROLE_TRI_MULT[role]) };
}

/** Shape emitted by Blender `tc_qa_audit` (all fields optional-tolerant). */
export interface AssetAuditReport {
  name: string;
  tris: number;
  materials: number;
  nonManifoldEdges?: number;
  loosVerts?: number;
  zeroAreaFaces?: number;
  floatingShells?: number;
  ngons?: number;
  uvMissing?: boolean;
  uvOutOfBounds?: boolean;
  uvOverlapRatio?: number;
  scaleApplied?: boolean;
  negativeScale?: boolean;
  maxTextureSize?: number;
  texelDensity?: number;
  hasLods?: boolean;
  hasCollision?: boolean;
  originAtBase?: boolean;
  nameOk?: boolean;
}

export type QaSeverity = "blocker" | "major" | "minor";

export interface QaIssue {
  code: string;
  severity: QaSeverity;
  message: string;
  fix: string;
}

export interface QaResult {
  name: string;
  score: number;
  pass: boolean;
  issues: QaIssue[];
}

const PENALTY: Record<QaSeverity, number> = { blocker: 30, major: 12, minor: 4 };

export function evaluateAssetAudit(
  report: AssetAuditReport,
  platform: GamePlatform = "pc",
  role: AssetRole = "prop",
): QaResult {
  const budget = getAssetBudget(platform, role);
  const issues: QaIssue[] = [];
  const add = (code: string, severity: QaSeverity, message: string, fix: string) =>
    issues.push({ code, severity, message, fix });

  if (report.tris > budget.maxTris) {
    add("TRI_BUDGET", report.tris > budget.maxTris * 2 ? "blocker" : "major",
      `${report.tris} tris exceeds ${budget.maxTris} (${platform}/${role})`,
      "tc_game_quad_retopo to target budget, then bake normal map from the high poly");
  }
  if (report.materials > budget.maxMaterials) {
    add("MATERIAL_COUNT", "major", `${report.materials} materials > ${budget.maxMaterials}`,
      "Merge into a texture atlas / trim sheet to cut draw calls");
  }
  if ((report.nonManifoldEdges ?? 0) > 0) {
    add("NON_MANIFOLD", "blocker", `${report.nonManifoldEdges} non-manifold edges`,
      "Merge by distance, fill holes, recalc normals; re-run audit");
  }
  if ((report.zeroAreaFaces ?? 0) > 0) {
    add("ZERO_AREA", "major", `${report.zeroAreaFaces} zero-area faces`, "Dissolve degenerate geometry");
  }
  if ((report.floatingShells ?? 0) > 0) {
    add("FLOATING_SHELLS", "major", `${report.floatingShells} floating shell(s) (<1% area)`,
      "tc_clean_ai_mesh to drop debris before retopo/bake");
  }
  if ((report.loosVerts ?? 0) > 0) {
    add("LOOSE_VERTS", "minor", `${report.loosVerts} loose vertices`, "Delete loose geometry");
  }
  if (report.uvMissing) {
    add("UV_MISSING", "blocker", "No UV map", "tc_game_smart_uv");
  } else {
    if (report.uvOutOfBounds) {
      add("UV_BOUNDS", "major", "UVs outside 0-1 (non-tiling asset)", "Repack islands into 0-1");
    }
    if ((report.uvOverlapRatio ?? 0) > 0.02) {
      add("UV_OVERLAP", "major", `UV overlap ${(100 * (report.uvOverlapRatio ?? 0)).toFixed(1)}%`,
        "Repack; overlap breaks baked AO/normal maps");
    }
  }
  if (report.scaleApplied === false || report.negativeScale) {
    add("SCALE", report.negativeScale ? "blocker" : "major",
      report.negativeScale ? "Negative scale (flipped normals in engine)" : "Unapplied scale",
      "Apply transforms (scale), recalc normals");
  }
  if ((report.maxTextureSize ?? 0) > budget.maxTextureSize) {
    add("TEXTURE_SIZE", "major", `Texture ${report.maxTextureSize}px > ${budget.maxTextureSize}px`,
      "Downscale or switch to trim sheets");
  }
  if (report.texelDensity !== undefined && report.texelDensity > 0) {
    const ratio = report.texelDensity / budget.texelDensity;
    if (Math.abs(ratio - 1) > budget.texelTolerance) {
      add("TEXEL_DENSITY", "minor",
        `Texel density ${report.texelDensity.toFixed(2)} vs target ${budget.texelDensity}`,
        "Rescale UV islands to uniform density");
    }
  }
  if (report.hasLods === false && report.tris > 3000) {
    add("NO_LOD", "minor", "No LOD chain", "tc_game_generate_lods");
  }
  if (report.hasCollision === false && role !== "hero_character") {
    add("NO_COLLISION", "minor", "No collision mesh", "tc_game_coacd_collision");
  }
  if (report.originAtBase === false) {
    add("ORIGIN", "minor", "Origin not at base/pivot", "Set origin to bottom-center or functional pivot");
  }
  if (report.nameOk === false) {
    add("NAMING", "minor", "Name violates convention SM_/SK_/T_ + PascalCase", "Rename asset");
  }

  const score = Math.max(0, 100 - issues.reduce((s, i) => s + PENALTY[i.severity], 0));
  const pass = !issues.some((i) => i.severity === "blocker") && score >= 80;
  return { name: report.name, score, pass, issues };
}

export function summarizeQa(results: QaResult[]): { pass: boolean; avgScore: number; blockers: number } {
  const blockers = results.reduce((n, r) => n + r.issues.filter((i) => i.severity === "blocker").length, 0);
  const avgScore = results.length ? Math.round(results.reduce((s, r) => s + r.score, 0) / results.length) : 0;
  return { pass: results.length > 0 && results.every((r) => r.pass), avgScore, blockers };
}
