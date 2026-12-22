/**
 * Lightweight, dependency-free glTF 2.0 binary (.glb) parser & orbit math helpers
 * for Tedcub's right-pane interactive 3D previewer.
 */

export interface GlbPrimitiveData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array | null;
  baseColor: [number, number, number, number];
  metallic: number;
  roughness: number;
}

export interface ParsedGlbScene {
  primitives: GlbPrimitiveData[];
  vertexCount: number;
  triangleCount: number;
  meshCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  center: [number, number, number];
  radius: number;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

function componentByteSize(componentType: number): number {
  switch (componentType) {
    case 5120: // BYTE
    case 5121: // UNSIGNED_BYTE
      return 1;
    case 5122: // SHORT
    case 5123: // UNSIGNED_SHORT
      return 2;
    case 5125: // UNSIGNED_INT
    case 5126: // FLOAT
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

  const primitives: GlbPrimitiveData[] = [];
  let vertexCount = 0;
  let triangleCount = 0;
  let meshCount = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  for (const mesh of meshes) {
    meshCount++;
    const prims = Array.isArray(mesh.primitives) ? mesh.primitives : [];
    for (const prim of prims) {
      const posIdx = prim.attributes?.POSITION;
      if (posIdx === undefined) continue;
      const positions = readAccessorAsFloat32(gltf, binBuffer, posIdx);
      if (!positions || positions.length < 9) continue;
      const indices =
        prim.indices !== undefined ? readIndicesAsUint32(gltf, binBuffer, prim.indices) : null;
      const normals =
        (prim.attributes?.NORMAL !== undefined
          ? readAccessorAsFloat32(gltf, binBuffer, prim.attributes.NORMAL)
          : null) || computeFlatNormals(positions, indices);

      const mat =
        prim.material !== undefined ? gltf.materials?.[prim.material] : undefined;
      const pbr = mat?.pbrMetallicRoughness || {};
      const bcf = Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length === 4
        ? (pbr.baseColorFactor as [number, number, number, number])
        : ([0.78, 0.81, 0.86, 1.0] as [number, number, number, number]);
      const metallic = typeof pbr.metallicFactor === "number" ? pbr.metallicFactor : 0.2;
      const roughness = typeof pbr.roughnessFactor === "number" ? pbr.roughnessFactor : 0.45;

      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i];
        const y = positions[i + 1];
        const z = positions[i + 2];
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
      primitives.push({ positions, normals, indices, baseColor: bcf, metallic, roughness });
    }
  }

  if (primitives.length === 0) {
    throw new Error("未在 GLB 中找到可渲染的三角网格");
  }

  const center: [number, number, number] = [
    (min[0] + max[0]) * 0.5,
    (min[1] + max[1]) * 0.5,
    (min[2] + max[2]) * 0.5,
  ];
  const radius =
    Math.max(
      0.1,
      Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 0.5,
    );

  return {
    primitives,
    vertexCount,
    triangleCount,
    meshCount,
    boundsMin: [min[0], min[1], min[2]],
    boundsMax: [max[0], max[1], max[2]],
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
