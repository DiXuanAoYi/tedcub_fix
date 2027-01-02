import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCycloramaStageGeometry,
  buildFloorStageGeometry,
  buildWireframeLineIndices,
  evaluateAnimationChannel,
  parse3DModelBuffer,
  parseGlbBuffer,
} from "./glb-viewer.js";

function buildTestGlb(gltfJson: Record<string, any>, binBytes: Uint8Array): ArrayBuffer {
  const encoder = new TextEncoder();
  const rawJson = encoder.encode(JSON.stringify(gltfJson));
  const jsonPad = (4 - (rawJson.byteLength % 4)) % 4;
  const jsonChunkLen = rawJson.byteLength + jsonPad;
  const binPad = (4 - (binBytes.byteLength % 4)) % 4;
  const binChunkLen = binBytes.byteLength + binPad;
  const totalLen = 12 + 8 + jsonChunkLen + 8 + binChunkLen;

  const out = new ArrayBuffer(totalLen);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); // glTF
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);

  let off = 12;
  dv.setUint32(off, jsonChunkLen, true);
  dv.setUint32(off + 4, 0x4e4f534a, true); // JSON
  u8.set(rawJson, off + 8);
  for (let i = 0; i < jsonPad; i++) u8[off + 8 + rawJson.byteLength + i] = 0x20;
  off += 8 + jsonChunkLen;

  dv.setUint32(off, binChunkLen, true);
  dv.setUint32(off + 4, 0x004e4942, true); // BIN
  u8.set(binBytes, off + 8);
  return out;
}

test("glb-viewer: applies recursive scenes -> nodes -> children world matrices, UVs, images & animations", () => {
  // Single triangle in local space: (0,0,0), (1,0,0), (0,1,0)
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
  const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const animTimes = new Float32Array([0, 2]);
  const animTrans = new Float32Array([0, 0, 0, 4, 0, 0]);

  const totalBin =
    positions.byteLength + uvs.byteLength + fakePng.byteLength + animTimes.byteLength + animTrans.byteLength;
  const bin = new Uint8Array(totalBin);
  let cursor = 0;
  const posOff = cursor;
  bin.set(new Uint8Array(positions.buffer), cursor);
  cursor += positions.byteLength;
  const uvOff = cursor;
  bin.set(new Uint8Array(uvs.buffer), cursor);
  cursor += uvs.byteLength;
  const imgOff = cursor;
  bin.set(fakePng, cursor);
  cursor += fakePng.byteLength;
  const timeOff = cursor;
  bin.set(new Uint8Array(animTimes.buffer), cursor);
  cursor += animTimes.byteLength;
  const valOff = cursor;
  bin.set(new Uint8Array(animTrans.buffer), cursor);

  const gltf = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { translation: [10, 0, 0], children: [1] },
      { translation: [0, 5, 0], scale: [2, 2, 2], mesh: 0 },
    ],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 1 },
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [0.9, 0.2, 0.1, 1.0],
          baseColorTexture: { index: 0 },
          metallicFactor: 0.8,
          roughnessFactor: 0.25,
        },
        emissiveFactor: [0.1, 0.2, 0.3],
      },
    ],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: "image/png" }],
    animations: [
      {
        name: "SlideX",
        samplers: [{ input: 2, output: 3 }],
        channels: [{ sampler: 0, target: { node: 1, path: "translation" } }],
      },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: posOff, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: uvOff, byteLength: uvs.byteLength },
      { buffer: 0, byteOffset: imgOff, byteLength: fakePng.byteLength },
      { buffer: 0, byteOffset: timeOff, byteLength: animTimes.byteLength },
      { buffer: 0, byteOffset: valOff, byteLength: animTrans.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
      { bufferView: 3, componentType: 5126, count: 2, type: "SCALAR" },
      { bufferView: 4, componentType: 5126, count: 2, type: "VEC3" },
    ],
    buffers: [{ byteLength: totalBin }],
  };

  const parsed = parseGlbBuffer(buildTestGlb(gltf, bin));
  assert.equal(parsed.primitives.length, 1);
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.materialCount, 1);
  assert.equal(parsed.animations.length, 1);

  // Vertex 0: (0,0,0)*2 + (10,5,0) = (10, 5, 0)
  // Vertex 1: (1,0,0)*2 + (10,5,0) = (12, 5, 0)
  const p0 = parsed.primitives[0];
  assert.equal(p0.positions[0], 10);
  assert.equal(p0.positions[1], 5);
  assert.equal(p0.positions[3], 12);
  assert.equal(p0.positions[4], 5);
  assert.equal(p0.baseColorImageIndex, 0);
  assert.ok(p0.uvs && p0.uvs.length === 6);

  // Animation midpoint at t=1.0 -> [2, 0, 0]
  const mid = evaluateAnimationChannel(parsed.animations[0].channels[0], 1.0);
  assert.deepEqual(mid, [2, 0, 0]);
});

test("glb-viewer: parses OBJ/STL/PLY/OFF and extracts quad-only wireframe & studio stages", () => {
  const enc = new TextEncoder();

  // 1. OBJ with a quad face: 2 triangles (5 unique edges), but 4 native quad perimeter edges
  const objText = [
    "v 0 0 0",
    "v 1 0 0",
    "v 1 1 0",
    "v 0 1 0",
    "f 1 2 3 4",
  ].join("\n");
  const objScene = parse3DModelBuffer(enc.encode(objText).buffer, "plate.obj");
  assert.equal(objScene.triangleCount, 2);
  const allWire = buildWireframeLineIndices(objScene.primitives[0], false);
  const quadWire = buildWireframeLineIndices(objScene.primitives[0], true);
  assert.equal(allWire.length / 2, 5);
  assert.equal(quadWire.length / 2, 4);

  // 2. Coplanar quad-diagonal suppression on triangulated mesh without nativeQuadEdges (GLB/STL style)
  const strippedPrim = { ...objScene.primitives[0], nativeQuadEdges: null };
  const inferredQuadWire = buildWireframeLineIndices(strippedPrim, true);
  assert.equal(inferredQuadWire.length / 2, 4, "diagonal of coplanar quad should be hidden");

  // 3. ASCII STL
  const stlText = [
    "solid tri",
    "facet normal 0 0 1",
    "outer loop",
    "vertex 0 0 0",
    "vertex 1 0 0",
    "vertex 0 1 0",
    "endloop",
    "endfacet",
    "endsolid tri",
  ].join("\n");
  const stlScene = parse3DModelBuffer(enc.encode(stlText).buffer, "part.stl");
  assert.equal(stlScene.triangleCount, 1);

  // 4. ASCII PLY with quad
  const plyText = [
    "ply",
    "format ascii 1.0",
    "element vertex 4",
    "property float x",
    "property float y",
    "property float z",
    "element face 1",
    "property list uchar int vertex_indices",
    "end_header",
    "0 0 0",
    "1 0 0",
    "1 1 0",
    "0 1 0",
    "4 0 1 2 3",
  ].join("\n");
  const plyScene = parse3DModelBuffer(enc.encode(plyText).buffer, "scan.ply");
  assert.equal(plyScene.triangleCount, 2);
  assert.equal(buildWireframeLineIndices(plyScene.primitives[0], true).length / 2, 4);

  // 5. OFF with quad
  const offText = ["OFF", "4 1 0", "0 0 0", "1 0 0", "1 1 0", "0 1 0", "4 0 1 2 3"].join("\n");
  const offScene = parse3DModelBuffer(enc.encode(offText).buffer, "mesh.off");
  assert.equal(offScene.triangleCount, 2);
  assert.equal(buildWireframeLineIndices(offScene.primitives[0], true).length / 2, 4);

  // 6. Floor Stage & L-Curve Cyclorama Stage anchored to boundsMin[1]
  const floor = buildFloorStageGeometry(objScene.center, objScene.boundsMin, objScene.radius);
  assert.ok(floor.positions.length > 30 && floor.indices.length > 30);
  assert.ok(floor.gridLines && floor.gridLines.length > 24);
  const cove = buildCycloramaStageGeometry(objScene.center, objScene.boundsMin, objScene.boundsMax, objScene.radius);
  assert.ok(cove.positions.length > 60 && cove.indices.length > 60);
  let maxCoveZ = -Infinity;
  for (let i = 2; i < cove.positions.length; i += 3) {
    if (cove.positions[i] > maxCoveZ) maxCoveZ = cove.positions[i];
  }
  const expectedFrontZ = objScene.center[2] + objScene.radius * 4.6;
  assert.ok(
    Math.abs(maxCoveZ - expectedFrontZ) < 1e-4,
    `expected cyclorama frontZ=${expectedFrontZ}, got ${maxCoveZ}`,
  );
});
