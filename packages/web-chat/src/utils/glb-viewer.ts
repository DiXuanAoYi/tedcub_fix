/**
 * Full-featured, dependency-free glTF 2.0 binary (.glb) parser & matrix/animation math
 * for Tedcub's Showroom WebGL2 PBR 3D Preview Viewport (Pillar 7).
 *
 * Supports:
 * - Recursive scenes -> nodes -> children world matrix hierarchy (TRS & Matrix4)
 * - TEXCOORD_0, TANGENT (auto-computed fallback), NORMAL (flat/smooth fallback)
 * - Embedded PBR textures: baseColor, metallicRoughness, normal, occlusion, emissive
 * - Node TRS animations (translation / rotation / scale keyframes)
 */

export interface GlbEmbeddedImage {
  index: number;
  mimeType: string;
  bytes: Uint8Array;
}

export interface GlbPrimitiveData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array | null;
  indices: Uint32Array | null;
  /** Optional native polygon perimeter edges (from OBJ/PLY/OFF quads & n-gons) */
  nativeQuadEdges?: Uint32Array | null;
  baseColor: [number, number, number, number];
  emissiveFactor: [number, number, number];
  metallic: number;
  roughness: number;
  baseColorImageIndex: number | null;
  metallicRoughnessImageIndex: number | null;
  normalImageIndex: number | null;
  occlusionImageIndex: number | null;
  emissiveImageIndex: number | null;
  nodeIndex: number;
  localMatrix: Float32Array;
}

export interface GlbAnimationChannel {
  nodeIndex: number;
  path: "translation" | "rotation" | "scale";
  times: Float32Array;
  values: Float32Array;
}

export interface GlbAnimationClip {
  name: string;
  duration: number;
  channels: GlbAnimationChannel[];
}

export interface ParsedGlbScene {
  primitives: GlbPrimitiveData[];
  images: GlbEmbeddedImage[];
  animations: GlbAnimationClip[];
  vertexCount: number;
  triangleCount: number;
  meshCount: number;
  materialCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  dimensions: [number, number, number];
  center: [number, number, number];
  radius: number;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

function componentByteSize(componentType: number): number {
  switch (componentType) {
    case 5120:
    case 5121:
      return 1;
    case 5122:
    case 5123:
      return 2;
    case 5125:
    case 5126:
      return 4;
    default:
      return 0;
  }
}

function typeComponentCount(type: string): number {
  switch (type) {
    case "SCALAR":
      return 1;
    case "VEC2":
      return 2;
    case "VEC3":
      return 3;
    case "VEC4":
    case "MAT2":
      return 4;
    case "MAT3":
      return 9;
    case "MAT4":
      return 16;
    default:
      return 0;
  }
}

function readAccessorAsFloat32(
  gltf: Record<string, any>,
  bin: ArrayBuffer,
  accessorIndex: number,
): Float32Array | null {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor || accessor.bufferView === undefined) return null;
  const view = gltf.bufferViews?.[accessor.bufferView];
  if (!view) return null;
  const numComps = typeComponentCount(accessor.type);
  const compSize = componentByteSize(accessor.componentType);
  if (!numComps || !compSize || accessor.componentType !== 5126) return null;
  const count = Number(accessor.count || 0);
  const baseOffset = Number(view.byteOffset || 0) + Number(accessor.byteOffset || 0);
  const stride = Number(view.byteStride || numComps * compSize);
  const dv = new DataView(bin);
  const out = new Float32Array(count * numComps);
  for (let i = 0; i < count; i++) {
    const row = baseOffset + i * stride;
    if (row + numComps * 4 > bin.byteLength) break;
    for (let c = 0; c < numComps; c++) {
      out[i * numComps + c] = dv.getFloat32(row + c * 4, true);
    }
  }
  return out;
}

function readIndicesAsUint32(
  gltf: Record<string, any>,
  bin: ArrayBuffer,
  accessorIndex: number,
): Uint32Array | null {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor || accessor.bufferView === undefined) return null;
  const view = gltf.bufferViews?.[accessor.bufferView];
  if (!view) return null;
  const count = Number(accessor.count || 0);
  const compType = Number(accessor.componentType);
  const baseOffset = Number(view.byteOffset || 0) + Number(accessor.byteOffset || 0);
  const dv = new DataView(bin);
  const out = new Uint32Array(count);
  if (compType === 5125) {
    for (let i = 0; i < count; i++) out[i] = dv.getUint32(baseOffset + i * 4, true);
  } else if (compType === 5123) {
    for (let i = 0; i < count; i++) out[i] = dv.getUint16(baseOffset + i * 2, true);
  } else if (compType === 5121) {
    for (let i = 0; i < count; i++) out[i] = dv.getUint8(baseOffset + i);
  } else {
    return null;
  }
  return out;
}

export function identityMat4(): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

export function multiplyMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function composeTrsMatrix(
  t: [number, number, number] = [0, 0, 0],
  r: [number, number, number, number] = [0, 0, 0, 1],
  s: [number, number, number] = [1, 1, 1],
): Float32Array {
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const [sx, sy, sz] = s;
  return new Float32Array([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ]);
}

function nodeLocalMatrix(node: Record<string, any>): Float32Array {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    return new Float32Array(node.matrix);
  }
  const t: [number, number, number] = Array.isArray(node.translation) ? [node.translation[0], node.translation[1], node.translation[2]] : [0, 0, 0];
  const r: [number, number, number, number] = Array.isArray(node.rotation) ? [node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3]] : [0, 0, 0, 1];
  const s: [number, number, number] = Array.isArray(node.scale) ? [node.scale[0], node.scale[1], node.scale[2]] : [1, 1, 1];
  return composeTrsMatrix(t, r, s);
}

function transformPositions(src: Float32Array, m: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}

function transformNormals(src: Float32Array, m: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    const nx = m[0] * x + m[4] * y + m[8] * z;
    const ny = m[1] * x + m[5] * y + m[9] * z;
    const nz = m[2] * x + m[6] * y + m[10] * z;
    const len = Math.hypot(nx, ny, nz) || 1;
    out[i] = nx / len;
    out[i + 1] = ny / len;
    out[i + 2] = nz / len;
  }
  return out;
}

function computeFlatNormals(positions: Float32Array, indices: Uint32Array | null): Float32Array {
  const normals = new Float32Array(positions.length);
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? indices[t * 3] : t * 3;
    const i1 = indices ? indices[t * 3 + 1] : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2] : t * 3 + 2;
    const ax = positions[i1 * 3] - positions[i0 * 3];
    const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
    const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
    const bx = positions[i2 * 3] - positions[i0 * 3];
    const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
    const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    for (const idx of [i0, i1, i2]) {
      normals[idx * 3] += nx;
      normals[idx * 3 + 1] += ny;
      normals[idx * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

function resolveTextureImageIndex(gltf: Record<string, any>, texInfo: any): number | null {
  if (!texInfo || typeof texInfo.index !== "number") return null;
  const tex = gltf.textures?.[texInfo.index];
  if (!tex || typeof tex.source !== "number") return null;
  return tex.source;
}

export function evaluateAnimationChannel(ch: GlbAnimationChannel, timeSec: number): number[] {
  const n = ch.times.length;
  const stride = ch.path === "rotation" ? 4 : 3;
  if (n === 0) return stride === 4 ? [0, 0, 0, 1] : ch.path === "scale" ? [1, 1, 1] : [0, 0, 0];
  if (n === 1 || timeSec <= ch.times[0]) {
    return Array.from(ch.values.slice(0, stride));
  }
  if (timeSec >= ch.times[n - 1]) {
    return Array.from(ch.values.slice((n - 1) * stride, n * stride));
  }
  let idx = 0;
  while (idx < n - 2 && ch.times[idx + 1] < timeSec) idx++;
  const t0 = ch.times[idx];
  const t1 = ch.times[idx + 1];
  const u = t1 > t0 ? (timeSec - t0) / (t1 - t0) : 0;
  const res: number[] = [];
  for (let k = 0; k < stride; k++) {
    const a = ch.values[idx * stride + k];
    const b = ch.values[(idx + 1) * stride + k];
    res.push(a + (b - a) * u);
  }
  if (stride === 4) {
    const len = Math.hypot(res[0], res[1], res[2], res[3]) || 1;
    return [res[0] / len, res[1] / len, res[2] / len, res[3] / len];
  }
  return res;
}

export function parseGlbBuffer(buffer: ArrayBuffer): ParsedGlbScene {
  if (buffer.byteLength < 20) {
    throw new Error("GLB 文件过小或已损坏");
  }
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    throw new Error("不是有效的 glTF 2.0 二进制 (.glb) 文件");
  }
  const version = dv.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`不支持的 glTF 版本: ${version}`);
  }
  const totalLen = Math.min(buffer.byteLength, dv.getUint32(8, true));
  let offset = 12;
  let gltf: Record<string, any> | null = null;
  let binBuffer = new ArrayBuffer(0);
  const decoder = new TextDecoder("utf-8");

  while (offset + 8 <= totalLen) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(totalLen, start + chunkLen);
    if (chunkType === CHUNK_JSON) {
      const jsonText = decoder.decode(new Uint8Array(buffer, start, end - start));
      gltf = JSON.parse(jsonText);
    } else if (chunkType === CHUNK_BIN) {
      binBuffer = buffer.slice(start, end);
    }
    offset = start + chunkLen;
  }

  if (!gltf) {
    throw new Error("GLB 缺少 JSON 描述块");
  }

  // 1. Extract embedded images
  const images: GlbEmbeddedImage[] = [];
  if (Array.isArray(gltf.images)) {
    for (let i = 0; i < gltf.images.length; i++) {
      const img = gltf.images[i];
      if (typeof img?.bufferView === "number") {
        const bv = gltf.bufferViews?.[img.bufferView];
        if (bv) {
          const byteOffset = Number(bv.byteOffset || 0);
          const byteLength = Number(bv.byteLength || 0);
          if (byteOffset + byteLength <= binBuffer.byteLength) {
            images.push({
              index: i,
              mimeType: String(img.mimeType || "image/png"),
              bytes: new Uint8Array(binBuffer.slice(byteOffset, byteOffset + byteLength)),
            });
          }
        }
      }
    }
  }

  // 2. Traverse scene node hierarchy for world matrices
  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const meshInstances: Array<{ meshIndex: number; nodeIndex: number; worldMatrix: Float32Array }> = [];

  const visitNode = (nodeIndex: number, parentWorld: Float32Array) => {
    const node = nodes[nodeIndex];
    if (!node) return;
    const world = multiplyMat4(parentWorld, nodeLocalMatrix(node));
    if (typeof node.mesh === "number") {
      meshInstances.push({ meshIndex: node.mesh, nodeIndex, worldMatrix: world });
    }
    if (Array.isArray(node.children)) {
      for (const childIdx of node.children) {
        visitNode(Number(childIdx), world);
      }
    }
  };

  const sceneIdx = typeof gltf.scene === "number" ? gltf.scene : 0;
  const activeScene = Array.isArray(gltf.scenes) ? gltf.scenes[sceneIdx] : null;
  if (activeScene && Array.isArray(activeScene.nodes) && activeScene.nodes.length > 0) {
    for (const rootIdx of activeScene.nodes) {
      visitNode(Number(rootIdx), identityMat4());
    }
  } else if (nodes.length > 0) {
    for (let i = 0; i < nodes.length; i++) {
      if (typeof nodes[i]?.mesh === "number") {
        meshInstances.push({ meshIndex: nodes[i].mesh, nodeIndex: i, worldMatrix: nodeLocalMatrix(nodes[i]) });
      }
    }
  } else {
    for (let m = 0; m < meshes.length; m++) {
      meshInstances.push({ meshIndex: m, nodeIndex: -1, worldMatrix: identityMat4() });
    }
  }

  const primitives: GlbPrimitiveData[] = [];
  let vertexCount = 0;
  let triangleCount = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  for (const inst of meshInstances) {
    const mesh = meshes[inst.meshIndex];
    if (!mesh) continue;
    const prims = Array.isArray(mesh.primitives) ? mesh.primitives : [];
    for (const prim of prims) {
      const posIdx = prim.attributes?.POSITION;
      if (posIdx === undefined) continue;
      const rawPositions = readAccessorAsFloat32(gltf, binBuffer, posIdx);
      if (!rawPositions || rawPositions.length < 9) continue;
      const indices =
        prim.indices !== undefined ? readIndicesAsUint32(gltf, binBuffer, prim.indices) : null;
      const rawNormals =
        (prim.attributes?.NORMAL !== undefined
          ? readAccessorAsFloat32(gltf, binBuffer, prim.attributes.NORMAL)
          : null) || computeFlatNormals(rawPositions, indices);
      const uvs =
        prim.attributes?.TEXCOORD_0 !== undefined
          ? readAccessorAsFloat32(gltf, binBuffer, prim.attributes.TEXCOORD_0)
          : null;

      const positions = transformPositions(rawPositions, inst.worldMatrix);
      const normals = transformNormals(rawNormals, inst.worldMatrix);

      const mat = prim.material !== undefined ? gltf.materials?.[prim.material] : undefined;
      const pbr = mat?.pbrMetallicRoughness || {};
      const bcf: [number, number, number, number] =
        Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length === 4
          ? [pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2], pbr.baseColorFactor[3]]
          : [0.78, 0.81, 0.86, 1.0];
      const emissiveFactor: [number, number, number] =
        Array.isArray(mat?.emissiveFactor) && mat.emissiveFactor.length === 3
          ? [mat.emissiveFactor[0], mat.emissiveFactor[1], mat.emissiveFactor[2]]
          : [0, 0, 0];
      const metallic = typeof pbr.metallicFactor === "number" ? pbr.metallicFactor : 0.15;
      const roughness = typeof pbr.roughnessFactor === "number" ? pbr.roughnessFactor : 0.45;

      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i + 1], z = positions[i + 2];
        if (x < min[0]) min[0] = x;
        if (y < min[1]) min[1] = y;
        if (z < min[2]) min[2] = z;
        if (x > max[0]) max[0] = x;
        if (y > max[1]) max[1] = y;
        if (z > max[2]) max[2] = z;
      }

      const vCount = positions.length / 3;
      vertexCount += vCount;
      triangleCount += indices ? Math.floor(indices.length / 3) : Math.floor(vCount / 3);
      primitives.push({
        positions,
        normals,
        uvs,
        indices,
        baseColor: bcf,
        emissiveFactor,
        metallic,
        roughness,
        baseColorImageIndex: resolveTextureImageIndex(gltf, pbr.baseColorTexture),
        metallicRoughnessImageIndex: resolveTextureImageIndex(gltf, pbr.metallicRoughnessTexture),
        normalImageIndex: resolveTextureImageIndex(gltf, mat?.normalTexture),
        occlusionImageIndex: resolveTextureImageIndex(gltf, mat?.occlusionTexture),
        emissiveImageIndex: resolveTextureImageIndex(gltf, mat?.emissiveTexture),
        nodeIndex: inst.nodeIndex,
        localMatrix: inst.worldMatrix,
      });
    }
  }

  if (primitives.length === 0) {
    throw new Error("未在 GLB 中找到可渲染的三角网格");
  }

  // 3. Parse node TRS animations
  const animations: GlbAnimationClip[] = [];
  if (Array.isArray(gltf.animations)) {
    for (let aIdx = 0; aIdx < gltf.animations.length; aIdx++) {
      const anim = gltf.animations[aIdx];
      const channels: GlbAnimationChannel[] = [];
      let duration = 0;
      for (const ch of anim.channels || []) {
        const pathName = ch?.target?.path;
        if (pathName !== "translation" && pathName !== "rotation" && pathName !== "scale") continue;
        const sampler = anim.samplers?.[ch.sampler];
        if (!sampler) continue;
        const times = readAccessorAsFloat32(gltf, binBuffer, sampler.input);
        const values = readAccessorAsFloat32(gltf, binBuffer, sampler.output);
        if (!times || !values || times.length === 0) continue;
        duration = Math.max(duration, times[times.length - 1] || 0);
        channels.push({
          nodeIndex: Number(ch.target.node ?? -1),
          path: pathName,
          times,
          values,
        });
      }
      if (channels.length > 0) {
        animations.push({
          name: String(anim.name || `Clip_${aIdx + 1}`),
          duration,
          channels,
        });
      }
    }
  }

  const center: [number, number, number] = [
    (min[0] + max[0]) * 0.5,
    (min[1] + max[1]) * 0.5,
    (min[2] + max[2]) * 0.5,
  ];
  const dimensions: [number, number, number] = [
    Math.max(0, max[0] - min[0]),
    Math.max(0, max[1] - min[1]),
    Math.max(0, max[2] - min[2]),
  ];
  const radius = Math.max(0.1, Math.hypot(dimensions[0], dimensions[1], dimensions[2]) * 0.5);

  return {
    primitives,
    images,
    animations,
    vertexCount,
    triangleCount,
    meshCount: meshes.length,
    materialCount: Array.isArray(gltf.materials) ? gltf.materials.length : 0,
    boundsMin: [min[0], min[1], min[2]],
    boundsMax: [max[0], max[1], max[2]],
    dimensions,
    center,
    radius,
  };
}

export function buildPerspectiveMatrix(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function buildLookAtMatrix(
  eye: [number, number, number],
  target: [number, number, number],
  up: [number, number, number] = [0, 1, 0],
): Float32Array {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function finalizeParsedScene(
  primitives: GlbPrimitiveData[],
  images: GlbEmbeddedImage[] = [],
  animations: GlbAnimationClip[] = [],
  meshCount = primitives.length,
  materialCount = 1,
): ParsedGlbScene {
  if (primitives.length === 0) {
    throw new Error("未在模型文件中找到可渲染的网格几何体");
  }
  let vertexCount = 0;
  let triangleCount = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of primitives) {
    const vCount = Math.floor(p.positions.length / 3);
    vertexCount += vCount;
    triangleCount += p.indices ? Math.floor(p.indices.length / 3) : Math.floor(vCount / 3);
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i], y = p.positions[i + 1], z = p.positions[i + 2];
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
  }
  const center: [number, number, number] = [
    (min[0] + max[0]) * 0.5,
    (min[1] + max[1]) * 0.5,
    (min[2] + max[2]) * 0.5,
  ];
  const dimensions: [number, number, number] = [
    Math.max(0, max[0] - min[0]),
    Math.max(0, max[1] - min[1]),
    Math.max(0, max[2] - min[2]),
  ];
  const radius = Math.max(0.1, Math.hypot(dimensions[0], dimensions[1], dimensions[2]) * 0.5);
  return {
    primitives,
    images,
    animations,
    vertexCount,
    triangleCount,
    meshCount,
    materialCount,
    boundsMin: [min[0], min[1], min[2]],
    boundsMax: [max[0], max[1], max[2]],
    dimensions,
    center,
    radius,
  };
}

function decodeBase64DataUri(uri: string): Uint8Array | null {
  const comma = uri.indexOf(",");
  if (comma < 0) return null;
  const meta = uri.slice(0, comma);
  if (!meta.includes(";base64")) return null;
  const b64 = uri.slice(comma + 1).replace(/\s+/g, "");
  if (typeof atob === "function") {
    const binStr = atob(b64);
    const out = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) out[i] = binStr.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(Buffer.from(b64, "base64"));
}

/** Parse embedded glTF 2.0 JSON (.gltf with data: URI buffers) */
export function parseGltfJsonBuffer(buffer: ArrayBuffer): ParsedGlbScene {
  const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer));
  const gltf = JSON.parse(text) as Record<string, any>;
  const firstBufUri = typeof gltf.buffers?.[0]?.uri === "string" ? gltf.buffers[0].uri : "";
  const binBytes = firstBufUri.startsWith("data:") ? decodeBase64DataUri(firstBufUri) : null;
  if (!binBytes) {
    throw new Error("当前 .gltf 引用了外部 .bin 文件，请导出为内嵌 data URI 的 .gltf 或 .glb 格式");
  }
  // Repackage into a valid GLB in memory and reuse parseGlbBuffer
  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const binPad = (4 - (binBytes.byteLength % 4)) % 4;
  const totalLen = 12 + 8 + jsonBytes.byteLength + jsonPad + 8 + binBytes.byteLength + binPad;
  const glb = new ArrayBuffer(totalLen);
  const dv = new DataView(glb);
  const u8 = new Uint8Array(glb);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonBytes.byteLength + jsonPad, true);
  dv.setUint32(16, CHUNK_JSON, true);
  u8.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) u8[20 + jsonBytes.byteLength + i] = 0x20;
  const binChunkOff = 20 + jsonBytes.byteLength + jsonPad;
  dv.setUint32(binChunkOff, binBytes.byteLength + binPad, true);
  dv.setUint32(binChunkOff + 4, CHUNK_BIN, true);
  u8.set(binBytes, binChunkOff + 8);
  return parseGlbBuffer(glb);
}

/** Parse Wavefront .obj (preserves native quad/n-gon perimeter edges for quad-wireframe mode) */
export function parseObjBuffer(buffer: ArrayBuffer): ParsedGlbScene {
  const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer));
  const rawV: number[] = [];
  const rawVn: number[] = [];
  const rawVt: number[] = [];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const quadEdges: number[] = [];
  const vertCache = new Map<string, number>();

  const resolveIdx = (raw: string | undefined, count: number): number => {
    if (!raw) return -1;
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n === 0) return -1;
    return n > 0 ? n - 1 : count + n;
  };

  const getOrAddVert = (token: string): number => {
    const cached = vertCache.get(token);
    if (cached !== undefined) return cached;
    const parts = token.split("/");
    const vi = resolveIdx(parts[0], rawV.length / 3);
    const ti = resolveIdx(parts[1], rawVt.length / 2);
    const ni = resolveIdx(parts[2], rawVn.length / 3);
    if (vi < 0 || vi * 3 + 2 >= rawV.length) return -1;
    const outIdx = positions.length / 3;
    positions.push(rawV[vi * 3], rawV[vi * 3 + 1], rawV[vi * 3 + 2]);
    if (ni >= 0 && ni * 3 + 2 < rawVn.length) {
      normals.push(rawVn[ni * 3], rawVn[ni * 3 + 1], rawVn[ni * 3 + 2]);
    } else {
      normals.push(0, 0, 0);
    }
    if (ti >= 0 && ti * 2 + 1 < rawVt.length) {
      uvs.push(rawVt[ti * 2], rawVt[ti * 2 + 1]);
    } else {
      uvs.push(0, 0);
    }
    vertCache.set(token, outIdx);
    return outIdx;
  };

  let hasAnyNormal = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === "v" && parts.length >= 4) {
      rawV.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0, parseFloat(parts[3]) || 0);
    } else if (tag === "vn" && parts.length >= 4) {
      hasAnyNormal = true;
      rawVn.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0, parseFloat(parts[3]) || 0);
    } else if (tag === "vt" && parts.length >= 3) {
      rawVt.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0);
    } else if (tag === "f" && parts.length >= 4) {
      const faceVerts: number[] = [];
      for (let i = 1; i < parts.length; i++) {
        const idx = getOrAddVert(parts[i]);
        if (idx >= 0) faceVerts.push(idx);
      }
      if (faceVerts.length < 3) continue;
      // Record outer perimeter edges of the original face (quad/n-gon)
      for (let i = 0; i < faceVerts.length; i++) {
        quadEdges.push(faceVerts[i], faceVerts[(i + 1) % faceVerts.length]);
      }
      // Fan-triangulate
      for (let i = 1; i < faceVerts.length - 1; i++) {
        indices.push(faceVerts[0], faceVerts[i], faceVerts[i + 1]);
      }
    }
  }

  const posArr = new Float32Array(positions);
  const idxArr = new Uint32Array(indices);
  const normArr = hasAnyNormal ? new Float32Array(normals) : computeFlatNormals(posArr, idxArr);
  return finalizeParsedScene([
    {
      positions: posArr,
      normals: normArr,
      uvs: new Float32Array(uvs),
      indices: idxArr,
      nativeQuadEdges: quadEdges.length > 0 ? new Uint32Array(quadEdges) : null,
      baseColor: [0.78, 0.81, 0.86, 1.0],
      emissiveFactor: [0, 0, 0],
      metallic: 0.12,
      roughness: 0.42,
      baseColorImageIndex: null,
      metallicRoughnessImageIndex: null,
      normalImageIndex: null,
      occlusionImageIndex: null,
      emissiveImageIndex: null,
      nodeIndex: 0,
      localMatrix: identityMat4(),
    },
  ]);
}

/** Parse Binary & ASCII .stl */
export function parseStlBuffer(buffer: ArrayBuffer): ParsedGlbScene {
  if (buffer.byteLength < 15) throw new Error("STL 文件过小或已损坏");
  const dv = new DataView(buffer);
  const binaryTriCount = buffer.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  const expectedBinarySize = 84 + binaryTriCount * 50;
  const headerText = new TextDecoder("ascii").decode(new Uint8Array(buffer, 0, Math.min(80, buffer.byteLength))).trim();
  const isBinary =
    buffer.byteLength >= 84 &&
    binaryTriCount > 0 &&
    (expectedBinarySize === buffer.byteLength || !headerText.startsWith("solid"));

  if (isBinary) {
    const triCount = Math.min(binaryTriCount, Math.floor((buffer.byteLength - 84) / 50));
    const positions = new Float32Array(triCount * 9);
    const normals = new Float32Array(triCount * 9);
    let off = 84;
    for (let t = 0; t < triCount; t++) {
      let nx = dv.getFloat32(off, true);
      let ny = dv.getFloat32(off + 4, true);
      let nz = dv.getFloat32(off + 8, true);
      const ax = dv.getFloat32(off + 12, true);
      const ay = dv.getFloat32(off + 16, true);
      const az = dv.getFloat32(off + 20, true);
      const bx = dv.getFloat32(off + 24, true);
      const by = dv.getFloat32(off + 28, true);
      const bz = dv.getFloat32(off + 32, true);
      const cx = dv.getFloat32(off + 36, true);
      const cy = dv.getFloat32(off + 40, true);
      const cz = dv.getFloat32(off + 44, true);
      if (Math.hypot(nx, ny, nz) < 1e-6) {
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        nx = uy * vz - uz * vy;
        ny = uz * vx - ux * vz;
        nz = ux * vy - uy * vx;
      }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;
      const base = t * 9;
      positions[base] = ax; positions[base + 1] = ay; positions[base + 2] = az;
      positions[base + 3] = bx; positions[base + 4] = by; positions[base + 5] = bz;
      positions[base + 6] = cx; positions[base + 7] = cy; positions[base + 8] = cz;
      for (let k = 0; k < 3; k++) {
        normals[base + k * 3] = nx;
        normals[base + k * 3 + 1] = ny;
        normals[base + k * 3 + 2] = nz;
      }
      off += 50;
    }
    return finalizeParsedScene([
      {
        positions,
        normals,
        uvs: null,
        indices: null,
        baseColor: [0.76, 0.8, 0.85, 1.0],
        emissiveFactor: [0, 0, 0],
        metallic: 0.2,
        roughness: 0.38,
        baseColorImageIndex: null,
        metallicRoughnessImageIndex: null,
        normalImageIndex: null,
        occlusionImageIndex: null,
        emissiveImageIndex: null,
        nodeIndex: 0,
        localMatrix: identityMat4(),
      },
    ]);
  }

  // ASCII STL
  const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer));
  const positions: number[] = [];
  const vertRe = /vertex\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = vertRe.exec(text)) !== null) {
    positions.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
  }
  const posArr = new Float32Array(positions);
  const normArr = computeFlatNormals(posArr, null);
  return finalizeParsedScene([
    {
      positions: posArr,
      normals: normArr,
      uvs: null,
      indices: null,
      baseColor: [0.76, 0.8, 0.85, 1.0],
      emissiveFactor: [0, 0, 0],
      metallic: 0.2,
      roughness: 0.38,
      baseColorImageIndex: null,
      metallicRoughnessImageIndex: null,
      normalImageIndex: null,
      occlusionImageIndex: null,
      emissiveImageIndex: null,
      nodeIndex: 0,
      localMatrix: identityMat4(),
    },
  ]);
}

/** Parse ASCII & Binary Little-Endian .ply */
export function parsePlyBuffer(buffer: ArrayBuffer): ParsedGlbScene {
  const bytes = new Uint8Array(buffer);
  const headerProbe = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 16384)));
  const endHeaderMatch = /end_header\r?\n/.exec(headerProbe);
  if (!endHeaderMatch) throw new Error("无效的 PLY 文件：缺少 end_header");
  const headerEndOffset = endHeaderMatch.index + endHeaderMatch[0].length;
  const headerLines = headerProbe.slice(0, endHeaderMatch.index).split(/\r?\n/);

  let format: "ascii" | "binary_little_endian" = "ascii";
  let vertexCount = 0;
  let faceCount = 0;
  let currentElement = "";
  const vertexProps: Array<{ name: string; type: string }> = [];

  for (const raw of headerLines) {
    const parts = raw.trim().split(/\s+/);
    if (parts[0] === "format") {
      if (parts[1] === "binary_little_endian") format = "binary_little_endian";
      else if (parts[1] !== "ascii") throw new Error(`暂不支持的 PLY 格式: ${parts[1]}`);
    } else if (parts[0] === "element") {
      currentElement = parts[1] || "";
      if (currentElement === "vertex") vertexCount = parseInt(parts[2] || "0", 10);
      else if (currentElement === "face") faceCount = parseInt(parts[2] || "0", 10);
    } else if (parts[0] === "property" && currentElement === "vertex" && parts[1] !== "list") {
      vertexProps.push({ type: parts[1], name: parts[2] });
    }
  }

  const positions = new Float32Array(vertexCount * 3);
  const indices: number[] = [];
  const quadEdges: number[] = [];

  if (format === "ascii") {
    const bodyText = new TextDecoder("utf-8").decode(bytes.subarray(headerEndOffset));
    const lines = bodyText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const xIdx = Math.max(0, vertexProps.findIndex((p) => p.name === "x"));
    const yIdx = Math.max(1, vertexProps.findIndex((p) => p.name === "y"));
    const zIdx = Math.max(2, vertexProps.findIndex((p) => p.name === "z"));
    for (let i = 0; i < vertexCount && i < lines.length; i++) {
      const cols = lines[i].trim().split(/\s+/);
      positions[i * 3] = parseFloat(cols[xIdx]) || 0;
      positions[i * 3 + 1] = parseFloat(cols[yIdx]) || 0;
      positions[i * 3 + 2] = parseFloat(cols[zIdx]) || 0;
    }
    for (let f = 0; f < faceCount && vertexCount + f < lines.length; f++) {
      const cols = lines[vertexCount + f].trim().split(/\s+/);
      const n = parseInt(cols[0] || "0", 10);
      if (n < 3) continue;
      const verts: number[] = [];
      for (let k = 0; k < n; k++) verts.push(parseInt(cols[1 + k] || "0", 10));
      for (let k = 0; k < verts.length; k++) quadEdges.push(verts[k], verts[(k + 1) % verts.length]);
      for (let k = 1; k < verts.length - 1; k++) indices.push(verts[0], verts[k], verts[k + 1]);
    }
  } else {
    const dv = new DataView(buffer);
    let off = headerEndOffset;
    const readScalar = (t: string): number => {
      switch (t) {
        case "char": case "int8": { const v = dv.getInt8(off); off += 1; return v; }
        case "uchar": case "uint8": { const v = dv.getUint8(off); off += 1; return v; }
        case "short": case "int16": { const v = dv.getInt16(off, true); off += 2; return v; }
        case "ushort": case "uint16": { const v = dv.getUint16(off, true); off += 2; return v; }
        case "int": case "int32": { const v = dv.getInt32(off, true); off += 4; return v; }
        case "uint": case "uint32": { const v = dv.getUint32(off, true); off += 4; return v; }
        case "double": case "float64": { const v = dv.getFloat64(off, true); off += 8; return v; }
        default: { const v = dv.getFloat32(off, true); off += 4; return v; }
      }
    };
    for (let i = 0; i < vertexCount; i++) {
      for (const prop of vertexProps) {
        const val = readScalar(prop.type);
        if (prop.name === "x") positions[i * 3] = val;
        else if (prop.name === "y") positions[i * 3 + 1] = val;
        else if (prop.name === "z") positions[i * 3 + 2] = val;
      }
    }
    for (let f = 0; f < faceCount && off < buffer.byteLength; f++) {
      const n = dv.getUint8(off);
      off += 1;
      const verts: number[] = [];
      for (let k = 0; k < n && off + 4 <= buffer.byteLength; k++) {
        verts.push(dv.getInt32(off, true));
        off += 4;
      }
      if (verts.length < 3) continue;
      for (let k = 0; k < verts.length; k++) quadEdges.push(verts[k], verts[(k + 1) % verts.length]);
      for (let k = 1; k < verts.length - 1; k++) indices.push(verts[0], verts[k], verts[k + 1]);
    }
  }

  const idxArr = new Uint32Array(indices);
  return finalizeParsedScene([
    {
      positions,
      normals: computeFlatNormals(positions, idxArr),
      uvs: null,
      indices: idxArr,
      nativeQuadEdges: quadEdges.length > 0 ? new Uint32Array(quadEdges) : null,
      baseColor: [0.76, 0.8, 0.86, 1.0],
      emissiveFactor: [0, 0, 0],
      metallic: 0.12,
      roughness: 0.45,
      baseColorImageIndex: null,
      metallicRoughnessImageIndex: null,
      normalImageIndex: null,
      occlusionImageIndex: null,
      emissiveImageIndex: null,
      nodeIndex: 0,
      localMatrix: identityMat4(),
    },
  ]);
}

/** Parse Object File Format (.off) */
export function parseOffBuffer(buffer: ArrayBuffer): ParsedGlbScene {
  const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer));
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) throw new Error("OFF 文件内容不完整");
  let cursor = lines[0].toUpperCase().startsWith("OFF") ? 1 : 0;
  const headerParts = lines[0].toUpperCase() === "OFF" ? lines[cursor++].split(/\s+/) : lines[0].replace(/^OFF\s*/i, "").split(/\s+/);
  const vCount = parseInt(headerParts[0] || "0", 10);
  const fCount = parseInt(headerParts[1] || "0", 10);
  const positions = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount && cursor < lines.length; i++, cursor++) {
    const p = lines[cursor].split(/\s+/);
    positions[i * 3] = parseFloat(p[0]) || 0;
    positions[i * 3 + 1] = parseFloat(p[1]) || 0;
    positions[i * 3 + 2] = parseFloat(p[2]) || 0;
  }
  const indices: number[] = [];
  const quadEdges: number[] = [];
  for (let f = 0; f < fCount && cursor < lines.length; f++, cursor++) {
    const p = lines[cursor].split(/\s+/);
    const n = parseInt(p[0] || "0", 10);
    if (n < 3) continue;
    const verts: number[] = [];
    for (let k = 0; k < n; k++) verts.push(parseInt(p[1 + k] || "0", 10));
    for (let k = 0; k < verts.length; k++) quadEdges.push(verts[k], verts[(k + 1) % verts.length]);
    for (let k = 1; k < verts.length - 1; k++) indices.push(verts[0], verts[k], verts[k + 1]);
  }
  const idxArr = new Uint32Array(indices);
  return finalizeParsedScene([
    {
      positions,
      normals: computeFlatNormals(positions, idxArr),
      uvs: null,
      indices: idxArr,
      nativeQuadEdges: quadEdges.length > 0 ? new Uint32Array(quadEdges) : null,
      baseColor: [0.76, 0.8, 0.86, 1.0],
      emissiveFactor: [0, 0, 0],
      metallic: 0.12,
      roughness: 0.45,
      baseColorImageIndex: null,
      metallicRoughnessImageIndex: null,
      normalImageIndex: null,
      occlusionImageIndex: null,
      emissiveImageIndex: null,
      nodeIndex: 0,
      localMatrix: identityMat4(),
    },
  ]);
}

/** Unified 3D model parser supporting .glb, .gltf, .obj, .stl, .ply, .off */
export function parse3DModelBuffer(buffer: ArrayBuffer, fileName: string): ParsedGlbScene {
  const lower = (fileName || "").toLowerCase();
  if (lower.endsWith(".obj")) return parseObjBuffer(buffer);
  if (lower.endsWith(".stl")) return parseStlBuffer(buffer);
  if (lower.endsWith(".ply")) return parsePlyBuffer(buffer);
  if (lower.endsWith(".off")) return parseOffBuffer(buffer);
  if (lower.endsWith(".gltf")) return parseGltfJsonBuffer(buffer);
  // Auto-detect GLB magic even if filename has query params or generic extension
  if (buffer.byteLength >= 4 && new DataView(buffer).getUint32(0, true) === GLB_MAGIC) {
    return parseGlbBuffer(buffer);
  }
  return parseGlbBuffer(buffer);
}

/**
 * Build crisp deduplicated line indices for wireframe rendering.
 * When `quadOnly` is true:
 * - Uses native polygon perimeter edges if available (OBJ / PLY / OFF).
 * - Otherwise suppresses coplanar interior quad diagonals on triangulated meshes (GLB / GLTF / STL).
 */
export function buildWireframeLineIndices(prim: GlbPrimitiveData, quadOnly: boolean): Uint32Array {
  if (quadOnly && prim.nativeQuadEdges && prim.nativeQuadEdges.length >= 2) {
    return prim.nativeQuadEdges;
  }

  const pos = prim.positions;
  const idx = prim.indices;
  const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(pos.length / 9);
  if (triCount === 0) return new Uint32Array(0);

  if (!quadOnly) {
    const out: number[] = [];
    const seen = new Set<string>();
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx[t * 3] : t * 3;
      const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
      const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        const key = u < v ? `${u}_${v}` : `${v}_${u}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(u, v);
        }
      }
    }
    return new Uint32Array(out);
  }

  // Coplanar Quad-Diagonal Suppression (works even on split-vertex/non-indexed GLB & STL)
  const quantKey = (vi: number) =>
    `${Math.round(pos[vi * 3] * 10000)},${Math.round(pos[vi * 3 + 1] * 10000)},${Math.round(pos[vi * 3 + 2] * 10000)}`;

  interface EdgeRec {
    u: number;
    v: number;
    lenSq: number;
    tris: Array<{ nx: number; ny: number; nz: number; isLongest: boolean }>;
  }
  const edgeMap = new Map<string, EdgeRec>();

  const distSq = (i: number, j: number) => {
    const dx = pos[i * 3] - pos[j * 3];
    const dy = pos[i * 3 + 1] - pos[j * 3 + 1];
    const dz = pos[i * 3 + 2] - pos[j * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };

  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx[t * 3] : t * 3;
    const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
    const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
    const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;

    const dAB = distSq(a, b);
    const dBC = distSq(b, c);
    const dCA = distSq(c, a);
    const maxD = Math.max(dAB, dBC, dCA);

    const triEdges: Array<[number, number, number]> = [
      [a, b, dAB],
      [b, c, dBC],
      [c, a, dCA],
    ];
    for (const [e0, e1, d] of triEdges) {
      const k0 = quantKey(e0);
      const k1 = quantKey(e1);
      const key = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
      let rec = edgeMap.get(key);
      if (!rec) {
        rec = { u: e0, v: e1, lenSq: d, tris: [] };
        edgeMap.set(key, rec);
      }
      rec.tris.push({ nx, ny, nz, isLongest: d >= maxD * 0.96 });
    }
  }

  const out: number[] = [];
  for (const rec of edgeMap.values()) {
    if (rec.tris.length === 2) {
      const [t0, t1] = rec.tris;
      const dot = t0.nx * t1.nx + t0.ny * t1.ny + t0.nz * t1.nz;
      // Suppress shared edge when both adjacent triangles are coplanar AND this edge is the quad's interior diagonal
      if (dot > 0.992 && t0.isLongest && t1.isLongest) {
        continue;
      }
    }
    out.push(rec.u, rec.v);
  }
  return new Uint32Array(out);
}

export interface StudioStageMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  gridLines?: Float32Array;
}

/** Generate a grounded circular/square studio floor stage anchored at boundsMin[1] */
export function buildFloorStageGeometry(
  center: [number, number, number],
  boundsMin: [number, number, number],
  radius: number,
): StudioStageMesh {
  const y = boundsMin[1] - Math.max(0.002, radius * 0.003);
  const r = Math.max(1.2, radius * 3.4);
  const segs = 64;
  const positions: number[] = [center[0], y, center[2]];
  const normals: number[] = [0, 1, 0];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    positions.push(center[0] + Math.cos(a) * r, y, center[2] + Math.sin(a) * r);
    normals.push(0, 1, 0);
    if (i > 0) {
      indices.push(0, i, i + 1);
    }
  }

  // Subtle architectural studio floor grid lines
  const grid: number[] = [];
  const half = r * 0.72;
  const steps = 10;
  const gy = y + Math.max(0.001, radius * 0.0015);
  for (let i = -steps; i <= steps; i++) {
    const t = (i / steps) * half;
    const span = Math.sqrt(Math.max(0, half * half - t * t));
    if (span < 0.01) continue;
    grid.push(center[0] - span, gy, center[2] + t, center[0] + span, gy, center[2] + t);
    grid.push(center[0] + t, gy, center[2] - span, center[0] + t, gy, center[2] + span);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    gridLines: new Float32Array(grid),
  };
}

/** Generate a seamless L-shaped rounded studio cyclorama (infinity cove) anchored at boundsMin[1] */
export function buildCycloramaStageGeometry(
  center: [number, number, number],
  boundsMin: [number, number, number],
  boundsMax: [number, number, number],
  radius: number,
): StudioStageMesh {
  const floorY = boundsMin[1] - Math.max(0.002, radius * 0.003);
  const halfW = Math.max(2.0, radius * 3.8);
  const frontZ = center[2] + radius * 4.6;
  const curveStartZ = center[2] - radius * 1.15;
  const coveR = Math.max(0.45, radius * 0.95);
  const wallTopY = Math.max(boundsMax[1] + radius * 2.2, floorY + coveR + radius * 2.4);

  // Build smooth 2D profile in (z, y) with exact analytical normals (nz, ny)
  const profile: Array<{ z: number; y: number; nz: number; ny: number }> = [];
  // 1. Flat floor from frontZ -> curveStartZ
  profile.push({ z: frontZ, y: floorY, nz: 0, ny: 1 });
  profile.push({ z: curveStartZ, y: floorY, nz: 0, ny: 1 });
  // 2. Smooth quarter-circle fillet curve (L-curve infinity cove)
  const arcSegs = 24;
  const cy = floorY + coveR;
  const cz = curveStartZ;
  for (let i = 1; i <= arcSegs; i++) {
    const theta = (i / arcSegs) * (Math.PI * 0.5);
    const z = cz - Math.sin(theta) * coveR;
    const y = cy - Math.cos(theta) * coveR;
    // Inward normal pointing toward (+z, +y)
    const nz = Math.sin(theta);
    const ny = Math.cos(theta);
    profile.push({ z, y, nz, ny });
  }
  // 3. Seamless vertical backdrop wall up to wallTopY
  profile.push({ z: cz - coveR, y: wallTopY, nz: 1, ny: 0 });

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const xCols = 2; // left and right edge

  for (let p = 0; p < profile.length; p++) {
    const pt = profile[p];
    for (let c = 0; c < xCols; c++) {
      const x = c === 0 ? center[0] - halfW : center[0] + halfW;
      positions.push(x, pt.y, pt.z);
      normals.push(0, pt.ny, pt.nz);
    }
    if (p > 0) {
      const prev = (p - 1) * xCols;
      const curr = p * xCols;
      indices.push(prev, prev + 1, curr + 1, prev, curr + 1, curr);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
  };
}
