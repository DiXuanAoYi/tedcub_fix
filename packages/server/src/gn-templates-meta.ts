/**
 * GeoNodes template catalog (V4.3): static metadata so an agent can discover templates and
 * parameters with `tedcub_blender(action="gn_template", template="list")` without spawning Blender,
 * plus the host/instance conventions used by the one-shot `gn_template` action.
 */

export type GnHostKind = "curve" | "surface" | "anchor";

export interface GnTemplateMeta {
  id: string;
  title: string;
  hostKind: GnHostKind;
  /** Python kwarg name receiving the instance object(s); null when the template needs none. */
  instanceKw: string | null;
  instanceRequired: boolean;
  description: string;
  /** Build-time / modifier-exposed parameters with defaults. */
  params: Record<string, string | number | boolean | number[]>;
}

export const GN_TEMPLATES: GnTemplateMeta[] = [
  {
    id: "instance_along_curve", title: "沿曲线实例化", hostKind: "curve", instanceKw: "instance_obj", instanceRequired: true,
    description: "Instance object(s) along a curve (posts, lamps, clamps). spacing_length>0 switches to fixed-length spacing.",
    params: { count: 10, align_to_tangent: true, scale: 1, jitter_scale: 0, jitter_rot_deg: 0, seed: 0, spacing_length: 0 },
  },
  {
    id: "scatter_on_surface", title: "地表散布", hostKind: "surface", instanceKw: "instances", instanceRequired: true,
    description: "Scatter object(s) over a mesh surface; min_distance>0 uses Poisson-disk spacing.",
    params: { density: 2, seed: 0, scale: 1, jitter_scale: 0.3, yaw_jitter_deg: 360, tilt_jitter_deg: 5, min_distance: 0, align_to_normal: true, keep_surface: true },
  },
  {
    id: "array_grid", title: "3D 网格阵列", hostKind: "anchor", instanceKw: "instance_obj", instanceRequired: true,
    description: "Grid array via nested instancing (host geometry is replaced).",
    params: { count: [3, 3, 1], spacing: [1, 1, 1] },
  },
  {
    id: "array_radial", title: "环形阵列", hostKind: "anchor", instanceKw: "instance_obj", instanceRequired: true,
    description: "Ring of N instances around the origin.",
    params: { count: 8, radius: 2, rotate_offset_deg: 0, face_tangent: true },
  },
  {
    id: "wall_modular", title: "模块化错缝砌墙", hostKind: "curve", instanceKw: "module_obj", instanceRequired: true,
    description: "Brick/block wall along a curve with running-bond stagger. rows is build-time.",
    params: { rows: 4, module_length: 1, module_height: 0.5, stagger: true },
  },
  {
    id: "wall_slab", title: "整体墙体+门窗洞", hostKind: "anchor", instanceKw: null, instanceRequired: false,
    description: "Solid wall (base z=0, centered on X) with evenly spaced rectangular openings (boolean).",
    params: { length: 6, height: 3, thickness: 0.25, openings: 2, opening_width: 1.2, opening_height: 1.4, sill_height: 0.9 },
  },
  {
    id: "stairs", title: "台阶", hostKind: "anchor", instanceKw: null, instanceRequired: false,
    description: "Solid block stairs climbing +Y/+Z.",
    params: { steps: 10, rise: 0.18, run: 0.28, width: 1 },
  },
  {
    id: "fence", title: "围栏", hostKind: "curve", instanceKw: "post_obj", instanceRequired: false,
    description: "Posts (custom object or auto box) plus N horizontal rails along a curve. rails is build-time.",
    params: { post_count: 12, height: 1.2, rails: 2, rail_size: 0.06, post_size: 0.1 },
  },
];

export function getGnTemplate(id: string): GnTemplateMeta | undefined {
  return GN_TEMPLATES.find((t) => t.id === id);
}

const OBJECT_NAME_RE = /^[\w .\-\u4e00-\u9fff]{1,63}$/;

/** Validate and normalize user-provided params (JSON primitives / number arrays only). */
export function sanitizeGnParams(meta: GnTemplateMeta, raw: unknown): { ok: true; params: Record<string, unknown> } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, params: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "params must be an object" };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(k in meta.params)) {
      return { ok: false, error: `unknown param "${k}" for ${meta.id}; valid: ${Object.keys(meta.params).join(", ")}` };
    }
    const def = meta.params[k];
    if (Array.isArray(def)) {
      if (!Array.isArray(v) || v.length !== def.length || !v.every((x) => typeof x === "number" && Number.isFinite(x))) {
        return { ok: false, error: `param "${k}" must be an array of ${def.length} finite numbers` };
      }
    } else if (typeof def === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, error: `param "${k}" must be a finite number` };
    } else if (typeof def === "boolean") {
      if (typeof v !== "boolean") return { ok: false, error: `param "${k}" must be boolean` };
    }
    out[k] = v;
  }
  return { ok: true, params: out };
}

export function isSafeObjectName(name: unknown): name is string {
  return typeof name === "string" && OBJECT_NAME_RE.test(name);
}
