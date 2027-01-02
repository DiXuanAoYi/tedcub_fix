/**
 * Pure-TypeScript URDF, MJCF (MuJoCo XML), and LeRobot Episode parser + e-URDF safety auditor.
 * Works both in browser (DOMParser) and in Node.js unit tests (lightweight fallback XML tokenizer).
 */
import type {
  LeRobotEpisodeData,
  RobotGeomKind,
  RobotGeomSpec,
  RobotInertialSpec,
  RobotJointSpec,
  RobotJointType,
  RobotLinkSpec,
  RobotModelSpec,
  RobotObstacleSpec,
  RobotPose,
  RobotSafetyAuditReport,
  RobotSafetyIssue,
  RobotSensorSpec,
  Vec3,
} from "./robotics-types";

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function parseNums(raw: string | undefined, fallback: number[]): number[] {
  if (!raw) return fallback;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n));
  return parts.length > 0 ? parts : fallback;
}

function parseVec3(raw: string | undefined, fallback: Vec3 = [0, 0, 0]): Vec3 {
  const nums = parseNums(raw, fallback);
  return [nums[0] ?? fallback[0], nums[1] ?? fallback[1], nums[2] ?? fallback[2]];
}

function parseColor(raw: string | undefined, fallback: [number, number, number, number]): [number, number, number, number] {
  const nums = parseNums(raw, fallback);
  return [
    nums[0] ?? fallback[0],
    nums[1] ?? fallback[1],
    nums[2] ?? fallback[2],
    nums[3] ?? fallback[3],
  ];
}

function parsePoseFromOrigin(node: XmlNode | undefined): RobotPose {
  if (!node) return { xyz: [0, 0, 0], rpy: [0, 0, 0] };
  return {
    xyz: parseVec3(node.attrs.xyz, [0, 0, 0]),
    rpy: parseVec3(node.attrs.rpy, [0, 0, 0]),
  };
}

/**
 * Lightweight, dependency-free XML parser that works identically in Node.js and browsers.
 */
export function parseSimpleXml(xmlText: string): XmlNode | null {
  const cleaned = xmlText
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  if (!cleaned) return null;

  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  const tagRe = /<\/?([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(cleaned)) !== null) {
    const [full, tagName, attrRaw, selfClose] = match;
    const isClosing = full.startsWith("</");
    const textChunk = cleaned.slice(lastIndex, match.index).trim();
    if (textChunk && stack.length > 0) {
      stack[stack.length - 1].text += (stack[stack.length - 1].text ? " " : "") + textChunk;
    }
    lastIndex = tagRe.lastIndex;

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tagName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrRaw)) !== null) {
      attrs[am[1]] = am[2] ?? am[3] ?? "";
    }

    const node: XmlNode = { tag: tagName, attrs, children: [], text: "" };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else if (!root) {
      root = node;
    }
    if (!selfClose) {
      stack.push(node);
    }
  }

  return root;
}

function findChild(node: XmlNode, tag: string): XmlNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

function findChildren(node: XmlNode, tag: string): XmlNode[] {
  return node.children.filter((c) => c.tag === tag);
}

function parseUrdfGeometry(geomNode: XmlNode | undefined, idx: number, isCollision: boolean, origin: RobotPose, color: [number, number, number, number]): RobotGeomSpec | null {
  if (!geomNode) return null;
  const box = findChild(geomNode, "box");
  if (box) {
    return {
      id: `geom_box_${idx}`,
      kind: "box",
      isCollision,
      size: parseVec3(box.attrs.size, [0.1, 0.1, 0.1]),
      origin,
      color,
    };
  }
  const cyl = findChild(geomNode, "cylinder");
  if (cyl) {
    const r = Number(cyl.attrs.radius) || 0.04;
    const l = Number(cyl.attrs.length) || 0.2;
    return {
      id: `geom_cyl_${idx}`,
      kind: "cylinder",
      isCollision,
      size: [r, l, 0],
      origin,
      color,
    };
  }
  const sph = findChild(geomNode, "sphere");
  if (sph) {
    const r = Number(sph.attrs.radius) || 0.05;
    return {
      id: `geom_sph_${idx}`,
      kind: "sphere",
      isCollision,
      size: [r, 0, 0],
      origin,
      color,
    };
  }
  const mesh = findChild(geomNode, "mesh");
  if (mesh) {
    return {
      id: `geom_mesh_${idx}`,
      kind: "mesh",
      isCollision,
      size: parseVec3(mesh.attrs.scale, [0.14, 0.14, 0.14]),
      origin,
      color,
      meshUri: mesh.attrs.filename || "",
    };
  }
  return null;
}

export function parseUrdfXml(xmlText: string): RobotModelSpec {
  const root = parseSimpleXml(xmlText);
  const warnings: string[] = [];
  if (!root || root.tag !== "robot") {
    throw new Error("Invalid URDF XML: missing <robot> root element.");
  }

  const materialColors = new Map<string, [number, number, number, number]>();
  for (const mat of findChildren(root, "material")) {
    const name = mat.attrs.name;
    const colNode = findChild(mat, "color");
    if (name && colNode?.attrs.rgba) {
      materialColors.set(name, parseColor(colNode.attrs.rgba, [0.65, 0.72, 0.82, 1]));
    }
  }

  const links: RobotLinkSpec[] = [];
  const sensors: RobotSensorSpec[] = [];
  const obstacles: RobotObstacleSpec[] = [];
  let geomCounter = 0;

  for (const linkNode of findChildren(root, "link")) {
    const name = linkNode.attrs.name || `link_${links.length}`;
    const visuals: RobotGeomSpec[] = [];
    const collisions: RobotGeomSpec[] = [];

    for (const vis of findChildren(linkNode, "visual")) {
      const origin = parsePoseFromOrigin(findChild(vis, "origin"));
      const matNode = findChild(vis, "material");
      let color: [number, number, number, number] = [0.62, 0.72, 0.86, 1];
      if (matNode) {
        const inlineColor = findChild(matNode, "color");
        if (inlineColor?.attrs.rgba) {
          color = parseColor(inlineColor.attrs.rgba, color);
        } else if (matNode.attrs.name && materialColors.has(matNode.attrs.name)) {
          color = materialColors.get(matNode.attrs.name)!;
        }
      }
      const g = parseUrdfGeometry(findChild(vis, "geometry"), geomCounter++, false, origin, color);
      if (g) visuals.push(g);
    }

    for (const col of findChildren(linkNode, "collision")) {
      const origin = parsePoseFromOrigin(findChild(col, "origin"));
      const g = parseUrdfGeometry(findChild(col, "geometry"), geomCounter++, true, origin, [0.2, 0.88, 0.55, 0.35]);
      if (g) collisions.push(g);
    }

    let inertial: RobotInertialSpec | undefined;
    const inertNode = findChild(linkNode, "inertial");
    if (inertNode) {
      const massNode = findChild(inertNode, "mass");
      const inertiaNode = findChild(inertNode, "inertia");
      inertial = {
        mass: Number(massNode?.attrs.value ?? 0),
        origin: parsePoseFromOrigin(findChild(inertNode, "origin")),
        inertia: [
          Number(inertiaNode?.attrs.ixx ?? 0.001),
          Number(inertiaNode?.attrs.iyy ?? 0.001),
          Number(inertiaNode?.attrs.izz ?? 0.001),
        ],
      };
    }

    links.push({ name, visuals, collisions, inertial });
  }

  const joints: RobotJointSpec[] = [];
  const childLinks = new Set<string>();

  for (const jNode of findChildren(root, "joint")) {
    const name = jNode.attrs.name || `joint_${joints.length}`;
    const rawType = (jNode.attrs.type || "fixed").toLowerCase();
    const type: RobotJointType =
      rawType === "revolute" || rawType === "continuous" || rawType === "prismatic" || rawType === "floating"
        ? rawType
        : "fixed";
    const parent = findChild(jNode, "parent")?.attrs.link || "";
    const child = findChild(jNode, "child")?.attrs.link || "";
    if (child) childLinks.add(child);
    const origin = parsePoseFromOrigin(findChild(jNode, "origin"));
    const axis = parseVec3(findChild(jNode, "axis")?.attrs.xyz, [0, 0, 1]);
    const limitNode = findChild(jNode, "limit");
    const limit = limitNode
      ? {
          lower: Number(limitNode.attrs.lower ?? -3.14159),
          upper: Number(limitNode.attrs.upper ?? 3.14159),
          effort: Number(limitNode.attrs.effort ?? 30),
          velocity: Number(limitNode.attrs.velocity ?? 2),
        }
      : undefined;
    const defaultValue = limit ? Math.max(limit.lower, Math.min(limit.upper, 0)) : 0;
    joints.push({ name, type, parent, child, origin, axis, limit, defaultValue });
  }

  // Optional Tedcub sensor & obstacle annotations inside URDF
  for (const sNode of findChildren(root, "sensor")) {
    const kindRaw = (sNode.attrs.type || "lidar2d").toLowerCase();
    const kind =
      kindRaw === "camera" || kindRaw === "imu" || kindRaw === "force" ? kindRaw : "lidar2d";
    const linkName = sNode.attrs.link || links[0]?.name || "base_link";
    const origin = parsePoseFromOrigin(findChild(sNode, "origin"));
    sensors.push({
      name: sNode.attrs.name || `sensor_${sensors.length}`,
      kind,
      linkName,
      origin,
      lidarParams:
        kind === "lidar2d"
          ? {
              rayCount: Math.max(4, Number(sNode.attrs.rays || 24)),
              minAngle: Number(sNode.attrs.min_angle ?? -Math.PI),
              maxAngle: Number(sNode.attrs.max_angle ?? Math.PI),
              maxRange: Number(sNode.attrs.max_range ?? 3.2),
            }
          : undefined,
      cameraParams:
        kind === "camera"
          ? {
              fovDeg: Number(sNode.attrs.fov ?? 60),
              near: 0.08,
              far: Number(sNode.attrs.far ?? 1.8),
              aspect: 1.33,
            }
          : undefined,
    });
  }

  for (const oNode of findChildren(root, "obstacle")) {
    const kindRaw = (oNode.attrs.type || "box").toLowerCase();
    obstacles.push({
      id: oNode.attrs.name || `obs_${obstacles.length}`,
      name: oNode.attrs.name || `Obstacle ${obstacles.length + 1}`,
      kind: kindRaw === "cylinder" || kindRaw === "sphere" ? kindRaw : "box",
      position: parseVec3(oNode.attrs.xyz, [0.4, 0, 0.1]),
      size: parseVec3(oNode.attrs.size, [0.12, 0.12, 0.12]),
      color: parseColor(oNode.attrs.rgba, [0.95, 0.55, 0.22, 0.92]),
    });
  }

  const rootLink = links.find((l) => !childLinks.has(l.name))?.name || links[0]?.name || "base_link";
  const parentSet = new Set(joints.map((j) => j.parent));
  const leafLinks = links.filter((l) => !parentSet.has(l.name));
  const endEffectorLink = leafLinks[leafLinks.length - 1]?.name || links[links.length - 1]?.name;

  if (links.length === 0) {
    warnings.push("URDF contains no <link> definitions.");
  }

  return {
    name: root.attrs.name || "urdf_robot",
    format: "urdf",
    rootLink,
    links,
    joints,
    sensors,
    obstacles,
    endEffectorLink,
    rawSource: xmlText,
    warnings,
  };
}

export function parseMjcfXml(xmlText: string): RobotModelSpec {
  const root = parseSimpleXml(xmlText);
  const warnings: string[] = [];
  if (!root || root.tag !== "mujoco") {
    throw new Error("Invalid MJCF XML: missing <mujoco> root element.");
  }

  const worldbody = findChild(root, "worldbody");
  if (!worldbody) {
    throw new Error("Invalid MJCF XML: missing <worldbody>.");
  }

  const links: RobotLinkSpec[] = [
    {
      name: "world",
      visuals: [],
      collisions: [],
    },
  ];
  const joints: RobotJointSpec[] = [];
  const sensors: RobotSensorSpec[] = [];
  const obstacles: RobotObstacleSpec[] = [];
  let geomIdx = 0;

  function parseMjcfGeom(gNode: XmlNode): RobotGeomSpec {
    const rawType = (gNode.attrs.type || "box").toLowerCase();
    const kind: RobotGeomKind =
      rawType === "sphere" || rawType === "cylinder" || rawType === "capsule" || rawType === "plane" || rawType === "mesh"
        ? rawType
        : "box";
    const rawSize = parseNums(gNode.attrs.size, [0.05, 0.05, 0.05]);
    let size: Vec3 = [0.1, 0.1, 0.1];
    if (kind === "box") {
      // MuJoCo box size is half-extents -> convert to full extents
      size = [(rawSize[0] ?? 0.05) * 2, (rawSize[1] ?? rawSize[0] ?? 0.05) * 2, (rawSize[2] ?? rawSize[0] ?? 0.05) * 2];
    } else if (kind === "cylinder" || kind === "capsule") {
      size = [rawSize[0] ?? 0.03, (rawSize[1] ?? 0.12) * 2, 0];
    } else if (kind === "sphere") {
      size = [rawSize[0] ?? 0.05, 0, 0];
    } else if (kind === "plane") {
      size = [(rawSize[0] ?? 2) * 2, (rawSize[1] ?? 2) * 2, 0.01];
    }

    const origin: RobotPose = {
      xyz: parseVec3(gNode.attrs.pos, [0, 0, 0]),
      rpy: parseVec3(gNode.attrs.euler, [0, 0, 0]),
    };

    // Handle fromto attribute for capsules/cylinders
    if (gNode.attrs.fromto) {
      const ft = parseNums(gNode.attrs.fromto, [0, 0, 0, 0, 0, 0.2]);
      if (ft.length >= 6) {
        const dx = ft[3] - ft[0];
        const dy = ft[4] - ft[1];
        const dz = ft[5] - ft[2];
        const len = Math.hypot(dx, dy, dz) || 0.1;
        origin.xyz = [(ft[0] + ft[3]) * 0.5, (ft[1] + ft[4]) * 0.5, (ft[2] + ft[5]) * 0.5];
        const radius = rawSize[0] ?? 0.03;
        size = [radius, len, 0];
        // Approximate pitch/roll from direction vector relative to +Z
        const pitch = Math.atan2(Math.hypot(dx, dy), dz);
        const yaw = Math.atan2(dy, dx);
        origin.rpy = [0, pitch, yaw];
      }
    }

    return {
      id: gNode.attrs.name || `mj_geom_${geomIdx++}`,
      name: gNode.attrs.name,
      kind,
      size,
      origin,
      color: parseColor(gNode.attrs.rgba, [0.35, 0.72, 0.95, 1]),
    };
  }

  // Static world obstacles (non-plane geoms directly inside worldbody)
  for (const gNode of findChildren(worldbody, "geom")) {
    const rawType = (gNode.attrs.type || "box").toLowerCase();
    if (rawType === "plane") continue;
    const parsed = parseMjcfGeom(gNode);
    obstacles.push({
      id: parsed.id,
      name: parsed.name || parsed.id,
      kind: parsed.kind === "cylinder" || parsed.kind === "sphere" ? parsed.kind : "box",
      position: parsed.origin.xyz,
      size: parsed.size,
      color: parsed.color,
    });
  }

  function visitBody(bodyNode: XmlNode, parentLinkName: string) {
    const linkName = bodyNode.attrs.name || `body_${links.length}`;
    const visuals: RobotGeomSpec[] = [];
    const collisions: RobotGeomSpec[] = [];
    let estMass = 0;

    for (const gNode of findChildren(bodyNode, "geom")) {
      const parsed = parseMjcfGeom(gNode);
      visuals.push(parsed);
      collisions.push({ ...parsed, id: `${parsed.id}_col`, isCollision: true });
      estMass += Number(gNode.attrs.mass ?? 0.45);
    }

    const inertNode = findChild(bodyNode, "inertial");
    const inertial: RobotInertialSpec | undefined = inertNode
      ? {
          mass: Number(inertNode.attrs.mass ?? estMass) || 0.5,
          origin: { xyz: parseVec3(inertNode.attrs.pos, [0, 0, 0]), rpy: [0, 0, 0] },
          inertia: parseVec3(inertNode.attrs.diaginertia, [0.005, 0.005, 0.005]),
        }
      : estMass > 0
        ? {
            mass: Number(estMass.toFixed(3)),
            origin: { xyz: [0, 0, 0], rpy: [0, 0, 0] },
            inertia: [0.005, 0.005, 0.005],
          }
        : undefined;

    links.push({ name: linkName, visuals, collisions, inertial });

    const bodyOrigin: RobotPose = {
      xyz: parseVec3(bodyNode.attrs.pos, [0, 0, 0]),
      rpy: parseVec3(bodyNode.attrs.euler, [0, 0, 0]),
    };

    const mjJoints = findChildren(bodyNode, "joint");
    if (mjJoints.length === 0) {
      joints.push({
        name: `fixed_${parentLinkName}_to_${linkName}`,
        type: "fixed",
        parent: parentLinkName,
        child: linkName,
        origin: bodyOrigin,
        axis: [0, 0, 1],
        defaultValue: 0,
      });
    } else {
      // Take primary joint (or chain multiple joints via virtual link if needed)
      const j0 = mjJoints[0];
      const mjType = (j0.attrs.type || "hinge").toLowerCase();
      const type: RobotJointType =
        mjType === "slide" ? "prismatic" : mjType === "free" ? "floating" : "revolute";
      const range = j0.attrs.range ? parseNums(j0.attrs.range, [-1.57, 1.57]) : undefined;
      const limit =
        type === "revolute" || type === "prismatic"
          ? {
              lower: range?.[0] ?? -1.57,
              upper: range?.[1] ?? 1.57,
              effort: 40,
              velocity: 3,
            }
          : undefined;
      joints.push({
        name: j0.attrs.name || `j_${linkName}`,
        type,
        parent: parentLinkName,
        child: linkName,
        origin: bodyOrigin,
        axis: parseVec3(j0.attrs.axis, [0, 1, 0]),
        limit,
        defaultValue: limit ? Math.max(limit.lower, Math.min(limit.upper, 0)) : 0,
      });
    }

    for (const camNode of findChildren(bodyNode, "camera")) {
      sensors.push({
        name: camNode.attrs.name || `cam_${sensors.length}`,
        kind: "camera",
        linkName,
        origin: { xyz: parseVec3(camNode.attrs.pos, [0, 0, 0]), rpy: [0, 0, 0] },
        cameraParams: {
          fovDeg: Number(camNode.attrs.fovy ?? 58),
          near: 0.05,
          far: 1.6,
          aspect: 1.33,
        },
      });
    }

    for (const childBody of findChildren(bodyNode, "body")) {
      visitBody(childBody, linkName);
    }
  }

  for (const topBody of findChildren(worldbody, "body")) {
    visitBody(topBody, "world");
  }

  const endEffectorLink = links[links.length - 1]?.name;
  return {
    name: root.attrs.model || "mjcf_robot",
    format: "mjcf",
    rootLink: "world",
    links,
    joints,
    sensors,
    obstacles,
    endEffectorLink,
    rawSource: xmlText,
    warnings,
  };
}

export function parseLeRobotEpisodeJson(jsonText: string): LeRobotEpisodeData {
  const parsed = JSON.parse(jsonText) as Partial<LeRobotEpisodeData>;
  if (!parsed || !Array.isArray(parsed.frames)) {
    throw new Error("Invalid LeRobot episode JSON: expected a 'frames' array.");
  }
  const jointNames =
    Array.isArray(parsed.jointNames) && parsed.jointNames.length > 0
      ? parsed.jointNames
      : Object.keys(parsed.frames[0]?.state || {});
  return {
    version: parsed.version || "lerobot/v2.1",
    datasetId: parsed.datasetId || "local/episode",
    episodeIndex: Number.isFinite(parsed.episodeIndex) ? Number(parsed.episodeIndex) : 0,
    robotTemplateId: parsed.robotTemplateId,
    robotName: parsed.robotName || "LeRobot Arm",
    fps: Math.max(1, Number(parsed.fps || 20)),
    taskDescription: parsed.taskDescription || "Embodied episode replay",
    jointNames,
    videoUrls: Array.isArray(parsed.videoUrls) ? parsed.videoUrls : [],
    frames: parsed.frames,
    urdfXml: parsed.urdfXml,
    mjcfXml: parsed.mjcfXml,
  };
}

export function parseRobotSourceAuto(sourceText: string, fileName = ""): {
  model: RobotModelSpec | null;
  episode: LeRobotEpisodeData | null;
} {
  const trimmed = sourceText.trim();
  const lower = fileName.toLowerCase();

  if (lower.endsWith(".lerobot.json") || trimmed.startsWith("{")) {
    const episode = parseLeRobotEpisodeJson(trimmed);
    let model: RobotModelSpec | null = null;
    if (episode.urdfXml) {
      model = parseUrdfXml(episode.urdfXml);
    } else if (episode.mjcfXml) {
      model = parseMjcfXml(episode.mjcfXml);
    }
    return { model, episode };
  }

  if (lower.endsWith(".mjcf") || /<mujoco[\s>]/i.test(trimmed)) {
    return { model: parseMjcfXml(trimmed), episode: null };
  }

  if (lower.endsWith(".urdf") || /<robot[\s>]/i.test(trimmed)) {
    return { model: parseUrdfXml(trimmed), episode: null };
  }

  throw new Error("Unrecognized robotics file format. Expected URDF (<robot>), MJCF (<mujoco>), or LeRobot JSON.");
}

/**
 * e-URDF / MJCF static & runtime safety firewall audit.
 */
export function auditRobotSafety(
  model: RobotModelSpec,
  jointValues?: Record<string, number>,
): RobotSafetyAuditReport {
  const issues: RobotSafetyIssue[] = [];
  const linkNames = new Set(model.links.map((l) => l.name));
  const actuatedJoints = model.joints.filter((j) => j.type !== "fixed");
  let totalMassKg = 0;

  for (const link of model.links) {
    if (link.name === "world") continue;
    if (!link.inertial) {
      issues.push({
        id: `inertial_${link.name}`,
        severity: "warning",
        code: "MISSING_INERTIAL",
        target: link.name,
        messageZh: `连杆 ${link.name} 缺少惯量/质量定义 (<inertial>)，MuJoCo 物理动力学可能不稳定。`,
        messageEn: `Link ${link.name} is missing <inertial> mass/inertia properties.`,
        fixHintZh: "为该连杆补充合理的 mass 与对角惯量 (ixx/iyy/izz)。",
        fixHintEn: "Add realistic mass and diagonal inertia (ixx/iyy/izz) to this link.",
      });
    } else if (link.inertial.mass <= 0) {
      issues.push({
        id: `mass_${link.name}`,
        severity: "error",
        code: "NON_POSITIVE_MASS",
        target: link.name,
        messageZh: `连杆 ${link.name} 质量 <= 0 (${link.inertial.mass} kg)，会导致动力学求解发散。`,
        messageEn: `Link ${link.name} has non-positive mass (${link.inertial.mass} kg).`,
        fixHintZh: "将 mass 设为正数（例如 0.05 ~ 5.0 kg）。",
        fixHintEn: "Set mass to a positive value (e.g. 0.05 - 5.0 kg).",
      });
    } else {
      totalMassKg += link.inertial.mass;
    }

    if (link.visuals.length > 0 && link.collisions.length === 0) {
      issues.push({
        id: `col_${link.name}`,
        severity: "info",
        code: "MISSING_COLLISION",
        target: link.name,
        messageZh: `连杆 ${link.name} 有视觉几何但缺少碰撞体 (<collision>)。`,
        messageEn: `Link ${link.name} has visual geometry but no <collision> collider.`,
        fixHintZh: "补充简化包围盒/胶囊碰撞体以启用接触力与防穿模检测。",
        fixHintEn: "Add a simplified box/capsule collision primitive for contact dynamics.",
      });
    }
  }

  // Check joint limits, bounds & graph connectivity
  const parentMap = new Map<string, string>();
  for (const joint of model.joints) {
    if (!linkNames.has(joint.parent) || !linkNames.has(joint.child)) {
      issues.push({
        id: `orphan_${joint.name}`,
        severity: "error",
        code: "ORPHAN_LINK",
        target: joint.name,
        messageZh: `关节 ${joint.name} 引用了不存在的父/子连杆 (${joint.parent} -> ${joint.child})。`,
        messageEn: `Joint ${joint.name} references missing parent/child link (${joint.parent} -> ${joint.child}).`,
        fixHintZh: "核对 <parent link=.../> 与 <child link=.../> 名称拼写。",
        fixHintEn: "Verify parent and child link names match declared <link> elements.",
      });
    } else {
      parentMap.set(joint.child, joint.parent);
    }

    if ((joint.type === "revolute" || joint.type === "prismatic") && !joint.limit) {
      issues.push({
        id: `limit_${joint.name}`,
        severity: "warning",
        code: "MISSING_JOINT_LIMIT",
        target: joint.name,
        messageZh: `驱动关节 ${joint.name} 未声明安全限位 (<limit>)。`,
        messageEn: `Actuated joint ${joint.name} is missing safety <limit> bounds.`,
        fixHintZh: "补充 lower / upper / effort / velocity 限位防止超程。",
        fixHintEn: "Define lower, upper, effort, and velocity bounds.",
      });
    } else if (joint.limit && joint.limit.lower > joint.limit.upper) {
      issues.push({
        id: `range_${joint.name}`,
        severity: "error",
        code: "INVALID_JOINT_RANGE",
        target: joint.name,
        messageZh: `关节 ${joint.name} 限位区间非法（lower ${joint.limit.lower} > upper ${joint.limit.upper}）。`,
        messageEn: `Joint ${joint.name} has inverted limit range (${joint.limit.lower} > ${joint.limit.upper}).`,
        fixHintZh: "确保 lower <= upper。",
        fixHintEn: "Ensure lower <= upper.",
      });
    }

    if (jointValues && joint.limit && Number.isFinite(jointValues[joint.name])) {
      const val = jointValues[joint.name];
      if (val < joint.limit.lower - 1e-4 || val > joint.limit.upper + 1e-4) {
        issues.push({
          id: `oob_${joint.name}`,
          severity: "error",
          code: "JOINT_OUT_OF_BOUNDS",
          target: joint.name,
          messageZh: `关节 ${joint.name} 当前值 ${val.toFixed(3)} 超出限位 [${joint.limit.lower}, ${joint.limit.upper}]。`,
          messageEn: `Joint ${joint.name} value ${val.toFixed(3)} exceeds [${joint.limit.lower}, ${joint.limit.upper}].`,
          fixHintZh: "将目标指令钳位到安全限位内。",
          fixHintEn: "Clamp joint target within safe limit bounds.",
        });
      }
    }
  }

  // Detect kinematic cycle
  for (const link of model.links) {
    const visited = new Set<string>();
    let cur: string | undefined = link.name;
    while (cur && parentMap.has(cur)) {
      if (visited.has(cur)) {
        issues.push({
          id: `cycle_${link.name}`,
          severity: "error",
          code: "KINEMATIC_CYCLE",
          target: link.name,
          messageZh: `检测到运动学闭环（连杆 ${link.name} 存在循环父子依赖）。`,
          messageEn: `Kinematic cycle detected involving link ${link.name}.`,
          fixHintZh: "URDF 必须为无环树结构，请移除循环关节或改用 MJCF equality 约束。",
          fixHintEn: "URDF must be an acyclic tree; break the cycle or use MJCF equality constraints.",
        });
        break;
      }
      visited.add(cur);
      cur = parentMap.get(cur);
    }
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warning").length;
  const infoCount = issues.filter((i) => i.severity === "info").length;
  const score = Math.max(0, Math.min(100, 100 - errorCount * 22 - warnCount * 8 - infoCount * 2));

  return {
    robotName: model.name,
    format: model.format,
    score,
    passed: errorCount === 0,
    linkCount: model.links.filter((l) => l.name !== "world").length,
    actuatedJointCount: actuatedJoints.length,
    totalMassKg: Number(totalMassKg.toFixed(3)),
    issues,
  };
}
