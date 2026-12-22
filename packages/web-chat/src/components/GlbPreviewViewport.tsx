import React, { useEffect, useRef, useState } from "react";
import { Box, Download, Grid3X3, Loader2, Pause, Play, RotateCcw } from "lucide-react";
import {
  buildLookAtMatrix,
  buildPerspectiveMatrix,
  parseGlbBuffer,
  type ParsedGlbScene,
} from "../utils/glb-viewer";

interface GlbPreviewViewportProps {
  src: string;
  name: string;
  isEn?: boolean;
  onFailed?: (reason: string) => void;
}

const VERT_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
uniform mat4 uProj;
uniform mat4 uView;
varying vec3 vNormal;
varying vec3 vWorldPos;
void main() {
  vNormal = normalize(aNormal);
  vWorldPos = aPosition;
  gl_Position = uProj * uView * vec4(aPosition, 1.0);
}
`;

const FRAG_SHADER = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform vec4 uBaseColor;
uniform float uMetallic;
uniform float uRoughness;
uniform vec3 uCameraPos;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L1 = normalize(vec3(0.7, 0.9, 0.8));
  vec3 L2 = normalize(vec3(-0.8, 0.35, -0.5));
  vec3 L3 = normalize(vec3(0.0, 0.6, -1.0));
  vec3 H1 = normalize(L1 + V);
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0) * 0.42;
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * max(dot(N, L3), 0.15) * 0.55;
  float specPow = mix(96.0, 8.0, clamp(uRoughness, 0.05, 1.0));
  float spec = pow(max(dot(N, H1), 0.0), specPow) * mix(0.35, 1.15, uMetallic);
  vec3 base = uBaseColor.rgb;
  vec3 ambient = base * 0.24;
  vec3 lit = ambient + base * (diff1 * 0.85 + diff2) + mix(vec3(1.0), base, uMetallic) * spec + vec3(0.75, 0.85, 1.0) * rim;
  gl_FragColor = vec4(lit / (lit + vec3(0.85)), 1.0);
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
  const [wireframe, setWireframe] = useState(false);

  const camRef = useRef({ yaw: 0.72, pitch: 0.42, distance: 3.2 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const autoRotateRef = useRef(autoRotate);
  const wireframeRef = useRef(wireframe);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    wireframeRef.current = wireframe;
  }, [wireframe]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(src)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (cancelled) return;
        const parsed = parseGlbBuffer(buf);
        camRef.current = { yaw: 0.72, pitch: 0.42, distance: Math.max(parsed.radius * 2.8, 0.8) };
        setScene(parsed);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = (err as Error)?.message || "GLB 加载失败";
        setError(msg);
        setLoading(false);
        onFailed?.(msg);
      });
    return () => {
      cancelled = true;
    };
  }, [src, onFailed]);

  useEffect(() => {
    if (!scene || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const gl = canvas.getContext("webgl", { antialias: true });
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
    const uProj = gl.getUniformLocation(prog, "uProj");
    const uView = gl.getUniformLocation(prog, "uView");
    const uBaseColor = gl.getUniformLocation(prog, "uBaseColor");
    const uMetallic = gl.getUniformLocation(prog, "uMetallic");
    const uRoughness = gl.getUniformLocation(prog, "uRoughness");
    const uCameraPos = gl.getUniformLocation(prog, "uCameraPos");

    const uintExt = gl.getExtension("OES_element_index_uint");

    const gpuPrims = scene.primitives.map((p) => {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, p.positions, gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, p.normals, gl.STATIC_DRAW);

      let idxBuf: WebGLBuffer | null = null;
      let idxType: number = gl.UNSIGNED_SHORT;
      let idxCount = 0;
      if (p.indices) {
        idxBuf = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        if (uintExt) {
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.indices, gl.STATIC_DRAW);
          idxType = gl.UNSIGNED_INT;
        } else {
          const u16 = new Uint16Array(p.indices.length);
          for (let i = 0; i < p.indices.length; i++) u16[i] = Math.min(65535, p.indices[i]);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u16, gl.STATIC_DRAW);
          idxType = gl.UNSIGNED_SHORT;
        }
        idxCount = p.indices.length;
      }

      return { p, posBuf, normBuf, idxBuf, idxType, idxCount };
    });

    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.06, 0.07, 0.1, 1.0);

    let rafId = 0;
    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      if (autoRotateRef.current && !dragRef.current.active) {
        camRef.current.yaw += 0.008;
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

      const drawMode = wireframeRef.current ? gl.LINES : gl.TRIANGLES;
      for (const gp of gpuPrims) {
        gl.uniform4f(uBaseColor, gp.p.baseColor[0], gp.p.baseColor[1], gp.p.baseColor[2], gp.p.baseColor[3]);
        gl.uniform1f(uMetallic, gp.p.metallic);
        gl.uniform1f(uRoughness, gp.p.roughness);

        gl.bindBuffer(gl.ARRAY_BUFFER, gp.posBuf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, gp.normBuf);
        gl.enableVertexAttribArray(aNorm);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

        if (gp.idxBuf && gp.idxCount > 0) {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gp.idxBuf);
          gl.drawElements(drawMode, gp.idxCount, gp.idxType, 0);
        } else {
          gl.drawArrays(drawMode, 0, gp.p.positions.length / 3);
        }
      }
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      for (const gp of gpuPrims) {
        gl.deleteBuffer(gp.posBuf);
        gl.deleteBuffer(gp.normBuf);
        if (gp.idxBuf) gl.deleteBuffer(gp.idxBuf);
      }
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [scene, isEn]);

  const handleReset = () => {
    if (!scene) return;
    camRef.current = { yaw: 0.72, pitch: 0.42, distance: Math.max(scene.radius * 2.8, 0.8) };
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-white/10 bg-slate-900/90 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 truncate">
          <Box className="h-3.5 w-3.5 shrink-0 text-orange-400" />
          <span className="truncate font-mono">{name}</span>
          {scene && (
            <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {scene.triangleCount.toLocaleString()} tris · {scene.vertexCount.toLocaleString()} verts
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] text-slate-200 hover:bg-white/10"
            title={isEn ? "Toggle turntable" : "自动旋转"}
          >
            {autoRotate ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{autoRotate ? (isEn ? "Pause" : "停转") : isEn ? "Spin" : "转盘"}</span>
          </button>
          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] ${wireframe ? "bg-orange-500/30 text-orange-200" : "text-slate-200 hover:bg-white/10"}`}
            title={isEn ? "Toggle wireframe" : "线框模式"}
          >
            <Grid3X3 className="h-3 w-3" />
            <span>{isEn ? "Wire" : "线框"}</span>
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
          camRef.current.distance = Math.max(scene.radius * 0.8, Math.min(scene.radius * 18, camRef.current.distance * factor));
        }}
      >
        <canvas ref={canvasRef} className="h-full w-full block" />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-300">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-400" />
            {isEn ? "Loading 3D model…" : "正在解析 3D 模型…"}
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-4 text-center text-xs text-rose-300">
            <span>{error}</span>
            <a
              href={src}
              download={name}
              className="rounded-md bg-white/10 px-3 py-1 text-slate-100 hover:bg-white/20"
            >
              {isEn ? "Download file" : "下载原始 .glb"}
            </a>
          </div>
        )}
        {!loading && !error && (
          <div className="pointer-events-none absolute bottom-2 left-3 rounded bg-black/45 px-2 py-0.5 text-[10px] text-slate-300">
            {isEn ? "Drag to orbit · Scroll to zoom" : "拖拽旋转视角 · 滚轮缩放"}
          </div>
        )}
      </div>
    </div>
  );
}
