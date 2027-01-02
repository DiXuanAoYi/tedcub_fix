import React, { useEffect, useRef, useState } from "react";
import { Box, Download, Grid3X3, Layers, Loader2, Pause, Play, RotateCcw, Square, SunMedium } from "lucide-react";
import {
  buildCycloramaStageGeometry,
  buildFloorStageGeometry,
  buildLookAtMatrix,
  buildPerspectiveMatrix,
  buildWireframeLineIndices,
  parse3DModelBuffer,
  type ParsedGlbScene,
  type StudioStageMesh,
} from "../utils/glb-viewer";

interface GlbPreviewViewportProps {
  src: string;
  name: string;
  isEn?: boolean;
  onFailed?: (reason: string) => void;
}

type DiagnosticMode = "pbr" | "clay" | "wireframe" | "normal" | "mr";
type StudioIblPreset = "obsidian" | "apple_white" | "daylight" | "cyber";
type StagePreset = "none" | "floor" | "cyclorama";

const IBL_CONFIGS: Record<
  StudioIblPreset,
  {
    labelZh: string;
    labelEn: string;
    bg: [number, number, number];
    sky: [number, number, number];
    ground: [number, number, number];
    keyColor: [number, number, number];
    rimColor: [number, number, number];
    stageColor: [number, number, number];
    wireColor: [number, number, number, number];
    gridColor: [number, number, number, number];
  }
> = {
  obsidian: {
    labelZh: "暗黑钛金展厅",
    labelEn: "Obsidian",
    bg: [0.055, 0.062, 0.082],
    sky: [0.32, 0.38, 0.48],
    ground: [0.06, 0.065, 0.08],
    keyColor: [1.0, 0.96, 0.9],
    rimColor: [0.55, 0.78, 1.0],
    stageColor: [0.12, 0.135, 0.17],
    wireColor: [0.98, 0.62, 0.24, 0.9],
    gridColor: [0.28, 0.33, 0.42, 0.55],
  },
  apple_white: {
    labelZh: "苹果白棚",
    labelEn: "Apple Soft",
    bg: [0.89, 0.91, 0.94],
    sky: [0.95, 0.96, 0.99],
    ground: [0.68, 0.7, 0.74],
    keyColor: [1.0, 0.99, 0.97],
    rimColor: [0.85, 0.92, 1.0],
    stageColor: [0.93, 0.94, 0.96],
    wireColor: [0.12, 0.16, 0.24, 0.85],
    gridColor: [0.68, 0.72, 0.78, 0.55],
  },
  daylight: {
    labelZh: "日光外景",
    labelEn: "Daylight",
    bg: [0.16, 0.22, 0.31],
    sky: [0.56, 0.74, 0.98],
    ground: [0.22, 0.19, 0.15],
    keyColor: [1.0, 0.91, 0.76],
    rimColor: [0.62, 0.82, 1.0],
    stageColor: [0.52, 0.55, 0.6],
    wireColor: [0.08, 0.12, 0.18, 0.85],
    gridColor: [0.35, 0.4, 0.48, 0.5],
  },
  cyber: {
    labelZh: "赛博霓虹",
    labelEn: "Cyber Neon",
    bg: [0.04, 0.035, 0.085],
    sky: [0.18, 0.42, 0.62],
    ground: [0.18, 0.06, 0.22],
    keyColor: [0.22, 0.88, 1.0],
    rimColor: [0.95, 0.28, 0.82],
    stageColor: [0.09, 0.09, 0.16],
    wireColor: [0.22, 0.92, 1.0, 0.92],
    gridColor: [0.38, 0.22, 0.55, 0.55],
  },
};

const VERT_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec2 aUv;
uniform mat4 uProj;
uniform mat4 uView;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec2 vUv;
void main() {
  vNormal = normalize(aNormal);
  vWorldPos = aPosition;
  vUv = aUv;
  gl_Position = uProj * uView * vec4(aPosition, 1.0);
}
`;

const FRAG_SHADER = `
precision highp float;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

uniform vec4 uBaseColor;
uniform vec3 uEmissive;
uniform float uMetallic;
uniform float uRoughness;
uniform vec3 uCameraPos;
uniform int uMode; // 0=PBR, 1=Clay, 2=Normal, 3=MR, 4=Unlit Wire/Grid
uniform int uIsStage;
uniform vec3 uStageCenter;
uniform float uStageRadius;

uniform sampler2D uBaseColorTex;
uniform sampler2D uMrTex;
uniform sampler2D uEmissiveTex;
uniform int uHasBaseColorTex;
uniform int uHasMrTex;
uniform int uHasEmissiveTex;

uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform vec3 uKeyColor;
uniform vec3 uRimColor;
uniform float uEnvRot;

const float PI = 3.14159265359;

vec3 rotateY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

float D_GGX(float NoH, float a) {
  float a2 = a * a;
  float denom = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

float G_SchlickGGX(float NoV, float k) {
  return NoV / max(NoV * (1.0 - k) + k, 0.0001);
}

float G_Smith(float NoV, float NoL, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return G_SchlickGGX(NoV, k) * G_SchlickGGX(NoL, k);
}

vec3 F_Schlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 ACESFilm(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 evalLight(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 albedo, float metallic, float roughness, vec3 F0) {
  vec3 H = normalize(V + L);
  float NoL = max(dot(N, L), 0.0);
  float NoV = max(dot(N, V), 0.001);
  float NoH = max(dot(N, H), 0.0);
  float HoV = max(dot(H, V), 0.0);

  float a = max(0.04, roughness * roughness);
  float D = D_GGX(NoH, a);
  float G = G_Smith(NoV, NoL, roughness);
  vec3 F = F_Schlick(HoV, F0);

  vec3 spec = (D * G * F) / max(4.0 * NoV * NoL, 0.001);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
  return (kD * albedo / PI + spec) * radiance * NoL;
}

void main() {
  if (uMode == 4) {
    gl_FragColor = uBaseColor;
    return;
  }
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);

  vec4 bcSample = uHasBaseColorTex == 1 ? texture2D(uBaseColorTex, vUv) : vec4(1.0);
  vec3 albedo = pow(clamp(uBaseColor.rgb * bcSample.rgb, 0.0, 1.0), vec3(2.2));

  float metallic = uMetallic;
  float roughness = uRoughness;
  if (uHasMrTex == 1) {
    vec4 mr = texture2D(uMrTex, vUv);
    roughness = clamp(roughness * mr.g, 0.04, 1.0);
    metallic = clamp(metallic * mr.b, 0.0, 1.0);
  }

  vec3 emissive = uEmissive;
  if (uHasEmissiveTex == 1) {
    emissive *= pow(texture2D(uEmissiveTex, vUv).rgb, vec3(2.2));
  }

  if (uMode == 2) {
    gl_FragColor = vec4(N * 0.5 + 0.5, 1.0);
    return;
  }
  if (uMode == 3) {
    gl_FragColor = vec4(metallic, roughness, 0.15, 1.0);
    return;
  }
  if (uMode == 1) {
    albedo = vec3(0.55, 0.56, 0.58);
    metallic = 0.0;
    roughness = 0.62;
    emissive = vec3(0.0);
  }

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  vec3 L_key = rotateY(normalize(vec3(0.65, 0.85, 0.72)), uEnvRot);
  vec3 L_fill = rotateY(normalize(vec3(-0.78, 0.35, -0.45)), uEnvRot);
  vec3 L_rim = rotateY(normalize(vec3(-0.25, 0.55, -0.9)), uEnvRot);

  vec3 Lo = vec3(0.0);
  Lo += evalLight(N, V, L_key, uKeyColor * 2.8, albedo, metallic, roughness, F0);
  Lo += evalLight(N, V, L_fill, uSkyColor * 1.05, albedo, metallic, roughness, F0);
  Lo += evalLight(N, V, L_rim, uRimColor * 1.85, albedo, metallic, roughness, F0);

  // Analytical Studio Hemisphere + Rotatable Softbox Strip Reflection IBL
  vec3 R = reflect(-V, N);
  vec3 R_env = rotateY(R, -uEnvRot);
  float hemi = N.y * 0.5 + 0.5;
  vec3 iblDiff = mix(uGroundColor, uSkyColor, hemi) * albedo * (1.0 - metallic) * 0.55;
  float strip = smoothstep(0.55, 0.95, dot(normalize(R_env), normalize(vec3(0.42, 0.78, 0.46)))) * mix(1.45, 0.2, roughness);
  vec3 F_env = F_Schlick(max(dot(N, V), 0.0), F0);
  vec3 iblSpec = F_env * (mix(uGroundColor, uSkyColor, R.y * 0.5 + 0.5) * 0.7 + uKeyColor * strip);

  vec3 color = iblDiff + iblSpec + Lo + emissive;
  if (uIsStage == 1) {
    // Analytical soft contact shadow under model footprint
    float dXZ = length(vWorldPos.xz - uStageCenter.xz);
    float dY = max(0.0, vWorldPos.y - uStageCenter.y);
    float shadow = mix(0.46, 1.0, smoothstep(0.0, max(0.15, uStageRadius * 0.95), dXZ + dY * 0.85));
    color *= shadow;
  }
  color = ACESFilm(color);
  color = pow(color, vec3(1.0 / 2.2));
  gl_FragColor = vec4(color, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("无法创建 WebGL Shader");
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s) || "Shader compile failed";
    gl.deleteShader(s);
    throw new Error(info);
  }
  return s;
}

export function GlbPreviewViewport({ src, name, isEn = false, onFailed }: GlbPreviewViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scene, setScene] = useState<ParsedGlbScene | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [mode, setMode] = useState<DiagnosticMode>("pbr");
  const [ibl, setIbl] = useState<StudioIblPreset>("obsidian");
  const [envRotDeg, setEnvRotDeg] = useState(0);
  const [stagePreset, setStagePreset] = useState<StagePreset>("floor");
  const [wireOverlay, setWireOverlay] = useState(false);
  const [quadOnlyWire, setQuadOnlyWire] = useState(false);

  const camRef = useRef({ yaw: 0.72, pitch: 0.38, distance: 3.2 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const autoRotateRef = useRef(autoRotate);
  const modeRef = useRef(mode);
  const iblRef = useRef(ibl);
  const envRotRef = useRef(envRotDeg);
  const stageRef = useRef(stagePreset);
  const wireOverlayRef = useRef(wireOverlay);
  const quadOnlyWireRef = useRef(quadOnlyWire);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    iblRef.current = ibl;
  }, [ibl]);

  useEffect(() => {
    envRotRef.current = envRotDeg;
  }, [envRotDeg]);

  useEffect(() => {
    stageRef.current = stagePreset;
  }, [stagePreset]);

  useEffect(() => {
    wireOverlayRef.current = wireOverlay;
  }, [wireOverlay]);

  useEffect(() => {
    quadOnlyWireRef.current = quadOnlyWire;
  }, [quadOnlyWire]);

  const isBlendFile = name.toLowerCase().endsWith(".blend");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const fetchUrl =
      isBlendFile && src.includes("/api/artifacts/raw?")
        ? src.replace("/api/artifacts/raw?", "/api/artifacts/blend-glb?")
        : src;
    const parseFilename = isBlendFile ? `${name.replace(/\.blend$/i, "")}.glb` : name;
    fetch(fetchUrl)
      .then(async (res) => {
        if (!res.ok) {
          const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errJson?.error || `HTTP ${res.status}`);
        }
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (cancelled) return;
        const parsed = parse3DModelBuffer(buf, parseFilename);
        camRef.current = { yaw: 0.72, pitch: 0.38, distance: Math.max(parsed.radius * 2.75, 0.8) };
        setScene(parsed);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = (err as Error)?.message || "3D 模型加载失败";
        setError(msg);
        setLoading(false);
        onFailed?.(msg);
      });
    return () => {
      cancelled = true;
    };
  }, [src, name, isBlendFile, onFailed]);

  useEffect(() => {
    if (!scene || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const gl =
      (canvas.getContext("webgl2", { antialias: true }) as WebGLRenderingContext | null) ||
      canvas.getContext("webgl", { antialias: true });
    if (!gl) {
      setError(isEn ? "WebGL is unavailable in this viewport" : "当前环境不支持 WebGL 3D 渲染");
      return;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const aPos = gl.getAttribLocation(prog, "aPosition");
    const aNorm = gl.getAttribLocation(prog, "aNormal");
    const aUv = gl.getAttribLocation(prog, "aUv");
    const uProj = gl.getUniformLocation(prog, "uProj");
    const uView = gl.getUniformLocation(prog, "uView");
    const uBaseColor = gl.getUniformLocation(prog, "uBaseColor");
    const uEmissive = gl.getUniformLocation(prog, "uEmissive");
    const uMetallic = gl.getUniformLocation(prog, "uMetallic");
    const uRoughness = gl.getUniformLocation(prog, "uRoughness");
    const uCameraPos = gl.getUniformLocation(prog, "uCameraPos");
    const uMode = gl.getUniformLocation(prog, "uMode");
    const uIsStage = gl.getUniformLocation(prog, "uIsStage");
    const uStageCenter = gl.getUniformLocation(prog, "uStageCenter");
    const uStageRadius = gl.getUniformLocation(prog, "uStageRadius");
    const uBaseColorTex = gl.getUniformLocation(prog, "uBaseColorTex");
    const uMrTex = gl.getUniformLocation(prog, "uMrTex");
    const uEmissiveTex = gl.getUniformLocation(prog, "uEmissiveTex");
    const uHasBaseColorTex = gl.getUniformLocation(prog, "uHasBaseColorTex");
    const uHasMrTex = gl.getUniformLocation(prog, "uHasMrTex");
    const uHasEmissiveTex = gl.getUniformLocation(prog, "uHasEmissiveTex");
    const uSkyColor = gl.getUniformLocation(prog, "uSkyColor");
    const uGroundColor = gl.getUniformLocation(prog, "uGroundColor");
    const uKeyColor = gl.getUniformLocation(prog, "uKeyColor");
    const uRimColor = gl.getUniformLocation(prog, "uRimColor");
    const uEnvRot = gl.getUniformLocation(prog, "uEnvRot");

    const isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    const uintExt = isWebGL2 ? true : Boolean(gl.getExtension("OES_element_index_uint"));

    // Decode embedded PBR textures asynchronously into WebGL textures
    const textureMap = new Map<number, WebGLTexture>();
    let disposed = false;
    for (const imgData of scene.images) {
      const tex = gl.createTexture();
      if (!tex) continue;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      textureMap.set(imgData.index, tex);
      const blob = new Blob([new Uint8Array(imgData.bytes)], { type: imgData.mimeType });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        if (disposed) return;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    }

    const gpuPrims = scene.primitives.map((p) => {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, p.positions, gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, p.normals, gl.STATIC_DRAW);

      const uvData = p.uvs || new Float32Array((p.positions.length / 3) * 2);
      const uvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uvData, gl.STATIC_DRAW);

      const createIndexBuf = (arr: Uint32Array) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
        if (uintExt) {
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, arr, gl.STATIC_DRAW);
          return { buf: b, type: gl.UNSIGNED_INT as number, count: arr.length };
        }
        const u16 = new Uint16Array(arr.length);
        for (let i = 0; i < arr.length; i++) u16[i] = Math.min(65535, arr[i]);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u16, gl.STATIC_DRAW);
        return { buf: b, type: gl.UNSIGNED_SHORT as number, count: arr.length };
      };

      const triIdx = p.indices ? createIndexBuf(p.indices) : { buf: null, type: gl.UNSIGNED_SHORT as number, count: 0 };
      const allWire = createIndexBuf(buildWireframeLineIndices(p, false));
      const quadWire = createIndexBuf(buildWireframeLineIndices(p, true));

      return {
        p,
        posBuf,
        normBuf,
        uvBuf,
        idxBuf: triIdx.buf,
        idxType: triIdx.type,
        idxCount: triIdx.count,
        allWireBuf: allWire.buf,
        allWireType: allWire.type,
        allWireCount: allWire.count,
        quadWireBuf: quadWire.buf,
        quadWireType: quadWire.type,
        quadWireCount: quadWire.count,
      };
    });

    const uploadStageMesh = (mesh: StudioStageMesh) => {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);

      const uvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array((mesh.positions.length / 3) * 2), gl.STATIC_DRAW);

      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      let idxType: number = gl.UNSIGNED_SHORT;
      if (uintExt) {
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        idxType = gl.UNSIGNED_INT;
      } else {
        const u16 = new Uint16Array(mesh.indices.length);
        for (let i = 0; i < mesh.indices.length; i++) u16[i] = Math.min(65535, mesh.indices[i]);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u16, gl.STATIC_DRAW);
      }

      let gridBuf: WebGLBuffer | null = null;
      let gridVertCount = 0;
      if (mesh.gridLines && mesh.gridLines.length >= 6) {
        gridBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.gridLines, gl.STATIC_DRAW);
        gridVertCount = mesh.gridLines.length / 3;
      }

      return { posBuf, normBuf, uvBuf, idxBuf, idxType, idxCount: mesh.indices.length, gridBuf, gridVertCount };
    };

    const floorStageGpu = uploadStageMesh(buildFloorStageGeometry(scene.center, scene.boundsMin, scene.radius));
    const cycloramaStageGpu = uploadStageMesh(
      buildCycloramaStageGeometry(scene.center, scene.boundsMin, scene.boundsMax, scene.radius),
    );

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    let rafId = 0;
    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const iblCfg = IBL_CONFIGS[iblRef.current];
      gl.viewport(0, 0, w, h);
      gl.clearColor(iblCfg.bg[0], iblCfg.bg[1], iblCfg.bg[2], 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      if (autoRotateRef.current && !dragRef.current.active) {
        camRef.current.yaw += 0.007;
      }
      const { yaw, pitch, distance } = camRef.current;
      const [cx, cy, cz] = scene.center;
      const cp = Math.cos(pitch);
      const eye: [number, number, number] = [
        cx + Math.sin(yaw) * cp * distance,
        cy + Math.sin(pitch) * distance,
        cz + Math.cos(yaw) * cp * distance,
      ];

      const proj = buildPerspectiveMatrix((45 * Math.PI) / 180, w / h, Math.max(0.01, scene.radius * 0.02), scene.radius * 40);
      const view = buildLookAtMatrix(eye, scene.center);
      gl.uniformMatrix4fv(uProj, false, proj);
      gl.uniformMatrix4fv(uView, false, view);
      gl.uniform3f(uCameraPos, eye[0], eye[1], eye[2]);
      gl.uniform3fv(uSkyColor, iblCfg.sky);
      gl.uniform3fv(uGroundColor, iblCfg.ground);
      gl.uniform3fv(uKeyColor, iblCfg.keyColor);
      gl.uniform3fv(uRimColor, iblCfg.rimColor);
      gl.uniform1f(uEnvRot, (envRotRef.current * Math.PI) / 180);

      const curMode = modeRef.current;
      const curStage = stageRef.current;
      const showWireOverlay = wireOverlayRef.current;
      const useQuadOnly = quadOnlyWireRef.current;

      gl.uniform3f(uStageCenter, scene.center[0], scene.boundsMin[1], scene.center[2]);
      gl.uniform1f(uStageRadius, Math.max(0.2, Math.hypot(scene.dimensions[0], scene.dimensions[2]) * 0.55));

      // 1. Render Exhibition Stage (Floor or L-Shaped Rounded Cyclorama)
      if (curStage !== "none") {
        const st = curStage === "cyclorama" ? cycloramaStageGpu : floorStageGpu;
        gl.uniform1i(uIsStage, 1);
        gl.uniform1i(uMode, 0);
        gl.uniform4f(uBaseColor, iblCfg.stageColor[0], iblCfg.stageColor[1], iblCfg.stageColor[2], 1.0);
        gl.uniform3f(uEmissive, 0, 0, 0);
        gl.uniform1f(uMetallic, 0.04);
        gl.uniform1f(uRoughness, curStage === "cyclorama" ? 0.78 : 0.62);
        gl.uniform1i(uHasBaseColorTex, 0);
        gl.uniform1i(uHasMrTex, 0);
        gl.uniform1i(uHasEmissiveTex, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, st.posBuf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, st.normBuf);
        gl.enableVertexAttribArray(aNorm);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);
        if (aUv >= 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, st.uvBuf);
          gl.enableVertexAttribArray(aUv);
          gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.idxBuf);
        gl.drawElements(gl.TRIANGLES, st.idxCount, st.idxType, 0);

        // Subtle studio floor grid lines for floor stage
        if (curStage === "floor" && st.gridBuf && st.gridVertCount > 0) {
          gl.uniform1i(uIsStage, 0);
          gl.uniform1i(uMode, 4);
          gl.uniform4fv(uBaseColor, iblCfg.gridColor);
          gl.bindBuffer(gl.ARRAY_BUFFER, st.gridBuf);
          gl.enableVertexAttribArray(aPos);
          gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
          gl.disableVertexAttribArray(aNorm);
          gl.vertexAttrib3f(aNorm, 0, 1, 0);
          if (aUv >= 0) gl.disableVertexAttribArray(aUv);
          gl.drawArrays(gl.LINES, 0, st.gridVertCount);
        }
      }

      // 2. Render 3D Model (Solid Pass + Optional Simultaneous Wireframe Pass)
      gl.uniform1i(uIsStage, 0);
      const renderSolid = curMode !== "wireframe";
      const renderWire = curMode === "wireframe" || showWireOverlay;
      const shaderMode = curMode === "clay" ? 1 : curMode === "normal" ? 2 : curMode === "mr" ? 3 : 0;

      if (renderSolid) {
        gl.uniform1i(uMode, shaderMode);
        if (renderWire) {
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(1.0, 1.0);
        } else {
          gl.disable(gl.POLYGON_OFFSET_FILL);
        }

        for (const gp of gpuPrims) {
          gl.uniform4f(uBaseColor, gp.p.baseColor[0], gp.p.baseColor[1], gp.p.baseColor[2], gp.p.baseColor[3]);
          gl.uniform3f(uEmissive, gp.p.emissiveFactor[0], gp.p.emissiveFactor[1], gp.p.emissiveFactor[2]);
          gl.uniform1f(uMetallic, gp.p.metallic);
          gl.uniform1f(uRoughness, gp.p.roughness);

          const bcTex = gp.p.baseColorImageIndex !== null ? textureMap.get(gp.p.baseColorImageIndex) : null;
          gl.uniform1i(uHasBaseColorTex, bcTex ? 1 : 0);
          if (bcTex) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, bcTex);
            gl.uniform1i(uBaseColorTex, 0);
          }

          const mrTex = gp.p.metallicRoughnessImageIndex !== null ? textureMap.get(gp.p.metallicRoughnessImageIndex) : null;
          gl.uniform1i(uHasMrTex, mrTex ? 1 : 0);
          if (mrTex) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, mrTex);
            gl.uniform1i(uMrTex, 1);
          }

          const emTex = gp.p.emissiveImageIndex !== null ? textureMap.get(gp.p.emissiveImageIndex) : null;
          gl.uniform1i(uHasEmissiveTex, emTex ? 1 : 0);
          if (emTex) {
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, emTex);
            gl.uniform1i(uEmissiveTex, 2);
          }

          gl.bindBuffer(gl.ARRAY_BUFFER, gp.posBuf);
          gl.enableVertexAttribArray(aPos);
          gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, gp.normBuf);
          gl.enableVertexAttribArray(aNorm);
          gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

          if (aUv >= 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, gp.uvBuf);
            gl.enableVertexAttribArray(aUv);
            gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
          }

          if (gp.idxBuf && gp.idxCount > 0) {
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gp.idxBuf);
            gl.drawElements(gl.TRIANGLES, gp.idxCount, gp.idxType, 0);
          } else {
            gl.drawArrays(gl.TRIANGLES, 0, gp.p.positions.length / 3);
          }
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      if (renderWire) {
        gl.uniform1i(uMode, 4);
        gl.uniform1i(uHasBaseColorTex, 0);
        gl.uniform1i(uHasMrTex, 0);
        gl.uniform1i(uHasEmissiveTex, 0);
        gl.uniform4fv(uBaseColor, iblCfg.wireColor);

        for (const gp of gpuPrims) {
          const wBuf = useQuadOnly ? gp.quadWireBuf : gp.allWireBuf;
          const wType = useQuadOnly ? gp.quadWireType : gp.allWireType;
          const wCount = useQuadOnly ? gp.quadWireCount : gp.allWireCount;
          if (!wBuf || wCount === 0) continue;

          gl.bindBuffer(gl.ARRAY_BUFFER, gp.posBuf);
          gl.enableVertexAttribArray(aPos);
          gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
          gl.disableVertexAttribArray(aNorm);
          gl.vertexAttrib3f(aNorm, 0, 1, 0);
          if (aUv >= 0) gl.disableVertexAttribArray(aUv);

          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wBuf);
          gl.drawElements(gl.LINES, wCount, wType, 0);
        }
      }
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      for (const tex of textureMap.values()) gl.deleteTexture(tex);
      for (const gp of gpuPrims) {
        gl.deleteBuffer(gp.posBuf);
        gl.deleteBuffer(gp.normBuf);
        gl.deleteBuffer(gp.uvBuf);
        if (gp.idxBuf) gl.deleteBuffer(gp.idxBuf);
        if (gp.allWireBuf) gl.deleteBuffer(gp.allWireBuf);
        if (gp.quadWireBuf) gl.deleteBuffer(gp.quadWireBuf);
      }
      for (const st of [floorStageGpu, cycloramaStageGpu]) {
        gl.deleteBuffer(st.posBuf);
        gl.deleteBuffer(st.normBuf);
        gl.deleteBuffer(st.uvBuf);
        gl.deleteBuffer(st.idxBuf);
        if (st.gridBuf) gl.deleteBuffer(st.gridBuf);
      }
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [scene, isEn]);

  const handleReset = () => {
    if (!scene) return;
    camRef.current = { yaw: 0.72, pitch: 0.38, distance: Math.max(scene.radius * 2.75, 0.8) };
  };

  const cycleIbl = () => {
    const order: StudioIblPreset[] = ["obsidian", "apple_white", "daylight", "cyber"];
    setIbl((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 bg-slate-900/95 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <Box className="h-3.5 w-3.5 shrink-0 text-orange-400" />
          <span className="truncate font-mono">{name}</span>
          {scene && (
            <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {scene.triangleCount.toLocaleString()} tris · {scene.vertexCount.toLocaleString()} verts ·{" "}
              {scene.dimensions.map((d) => d.toFixed(2)).join("×")}m
              {scene.animations.length > 0 ? ` · ${scene.animations.length} anim` : ""}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(["pbr", "clay", "wireframe", "normal", "mr"] as DiagnosticMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                mode === m ? "bg-orange-500/35 text-orange-100 font-semibold" : "text-slate-300 hover:bg-white/10"
              }`}
            >
              {m === "wireframe" ? (isEn ? "Wire" : "纯线框") : m === "clay" ? (isEn ? "Clay" : "白模") : m === "normal" ? "NRM" : m === "mr" ? "M/R" : "PBR"}
            </button>
          ))}
          <span className="mx-0.5 h-3 w-px bg-white/15" />
          <button
            type="button"
            onClick={() => setWireOverlay((v) => !v)}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
              wireOverlay && mode !== "wireframe"
                ? "bg-amber-500/35 text-amber-100 font-semibold"
                : "text-slate-300 hover:bg-white/10"
            }`}
            title={isEn ? "Show solid model + wireframe simultaneously" : "模型与线框同时显示"}
          >
            <Grid3X3 className="h-3 w-3" />
            <span>{isEn ? "Solid+Wire" : "模型+线框"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!wireOverlay && mode !== "wireframe") {
                setWireOverlay(true);
              }
              setQuadOnlyWire((v) => !v);
            }}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
              quadOnlyWire && (wireOverlay || mode === "wireframe")
                ? "bg-emerald-500/35 text-emerald-100 font-semibold"
                : "text-slate-300 hover:bg-white/10"
            }`}
            title={isEn ? "Show quad wireframe edges only (hide triangle diagonals)" : "只显示四边面线框（自动隐藏三角对角线）"}
          >
            <Square className="h-2.5 w-2.5" />
            <span>{isEn ? "Quads Only" : "仅四边面"}</span>
          </button>
          <span className="mx-0.5 h-3 w-px bg-white/15" />
          <button
            type="button"
            onClick={() => {
              const order: StagePreset[] = ["floor", "cyclorama", "none"];
              setStagePreset((prev) => order[(order.indexOf(prev) + 1) % order.length]);
            }}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
              stagePreset !== "none" ? "bg-violet-500/30 text-violet-100 font-medium" : "text-slate-300 hover:bg-white/10"
            }`}
            title={isEn ? "Switch Exhibition Stage (Floor / L-Curve Cyclorama / None)" : "切换展台（地面展台 / L型圆角展台 / 无展台）"}
          >
            <Layers className="h-3 w-3" />
            <span>
              {stagePreset === "floor"
                ? isEn
                  ? "Floor Stage"
                  : "地面展台"
                : stagePreset === "cyclorama"
                  ? isEn
                    ? "L-Curve Stage"
                    : "L型圆角展台"
                  : isEn
                    ? "No Stage"
                    : "无展台"}
            </span>
          </button>
          <button
            type="button"
            onClick={cycleIbl}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-white/10"
            title={isEn ? "Switch Studio IBL" : "切换展厅 IBL 环境光"}
          >
            <SunMedium className="h-3 w-3" />
            <span>{isEn ? IBL_CONFIGS[ibl].labelEn : IBL_CONFIGS[ibl].labelZh}</span>
          </button>
          <label
            className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-sky-200"
            title={isEn ? "Rotate environment light (0°–360°, double-click angle to reset)" : "旋转环境光方向（0°–360°，双击角度归零）"}
          >
            <span className="text-[9.5px] text-slate-400">{isEn ? "Light" : "光向"}</span>
            <input
              type="range"
              min={0}
              max={360}
              step={1}
              value={envRotDeg}
              onChange={(e) => setEnvRotDeg(Number(e.target.value))}
              className="h-1 w-14 cursor-pointer accent-sky-400"
              aria-label={isEn ? "Environment light rotation" : "环境光旋转角度"}
            />
            <button
              type="button"
              onClick={() => setEnvRotDeg(0)}
              className="w-7 text-right font-mono text-[9.5px] text-sky-200 hover:text-white"
              title={isEn ? "Reset light angle to 0°" : "重置环境光角度为 0°"}
            >
              {envRotDeg}°
            </button>
          </label>
          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/10"
            title={isEn ? "Toggle turntable" : "自动旋转"}
          >
            {autoRotate ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center rounded p-1 text-slate-200 hover:bg-white/10"
            title={isEn ? "Reset camera" : "重置视角"}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <a
            href={src}
            download={name}
            className="inline-flex items-center rounded p-1 text-slate-200 hover:bg-white/10"
            title={isEn ? "Download GLB" : "下载模型"}
          >
            <Download className="h-3 w-3" />
          </a>
        </div>
      </div>

      <div
        className="relative min-h-0 flex-1 cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => {
          dragRef.current = { active: true, x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          dragRef.current.x = e.clientX;
          dragRef.current.y = e.clientY;
          camRef.current.yaw -= dx * 0.01;
          camRef.current.pitch = Math.max(-1.45, Math.min(1.45, camRef.current.pitch + dy * 0.01));
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
        }}
        onWheel={(e) => {
          if (!scene) return;
          e.preventDefault();
          const factor = e.deltaY > 0 ? 1.12 : 0.89;
          camRef.current.distance = Math.max(scene.radius * 0.7, Math.min(scene.radius * 18, camRef.current.distance * factor));
        }}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-300">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-400" />
            {isBlendFile
              ? isEn
                ? "Converting .blend via local Blender to PBR Showroom…"
                : "正在通过本机 Blender 转换 .blend 为实时 3D 展厅预览…"
              : isEn
                ? "Loading 3D PBR Showroom…"
                : "正在加载 PBR 展厅视口…"}
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-4 text-center text-xs text-rose-300">
            <span>{error}</span>
            <a href={src} download={name} className="rounded-md bg-white/10 px-3 py-1 text-slate-100 hover:bg-white/20">
              {isEn ? "Download file" : "下载原始模型"}
            </a>
          </div>
        )}
        {!loading && !error && (
          <div className="pointer-events-none absolute bottom-2 left-3 flex items-center gap-2 rounded bg-black/50 px-2 py-0.5 text-[10px] text-slate-300">
            <Grid3X3 className="h-3 w-3 text-orange-400" />
            <span>
              {isEn
                ? "WebGL2 GGX PBR · BLEND/GLB/GLTF/OBJ/STL/PLY/OFF · Drag orbit · Scroll zoom"
                : "WebGL2 GGX PBR · 支持 BLEND/GLB/GLTF/OBJ/STL/PLY/OFF · 拖拽旋转 · 滚轮缩放"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
