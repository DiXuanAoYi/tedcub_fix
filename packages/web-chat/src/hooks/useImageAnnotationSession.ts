import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ChatAttachment } from "../api";
import {
  ANNOTATION_COLORS,
  cropImageRegionToPng,
  deserializeAnnotationsFromServer,
  formatImageAnnotationPayload,
  pushAnnotationHistory,
  redoAnnotationHistory,
  renderAnnotatedImageBlob,
  serializeAnnotationsToServer,
  undoAnnotationHistory,
  type AnnotationHistoryState,
  type ImageAnnotationItem,
  type ImageAnnotationTool,
  type ImageTransformState,
} from "../utils/image-annotations";
import type { SampledColorInfo } from "../components/ImageAnnotationOverlay";

const STORAGE_KEY = "tedcub_img_annotations_v1";
const PREFS_KEY = "tedcub_img_ann_prefs_v1";

function loadLocalMap(): Record<string, ImageAnnotationItem[]> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalList(key: string, items: ImageAnnotationItem[]): void {
  try {
    const map = loadLocalMap();
    if (items.length === 0) {
      delete map[key];
    } else {
      map[key] = items;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function loadPrefs(): { color: string; strokeWidth: number } {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { color: ANNOTATION_COLORS[0], strokeWidth: 3 };
    const parsed = JSON.parse(raw);
    const color =
      typeof parsed?.color === "string" && parsed.color.startsWith("#")
        ? parsed.color
        : ANNOTATION_COLORS[0];
    const strokeWidth =
      typeof parsed?.strokeWidth === "number" && parsed.strokeWidth >= 1 && parsed.strokeWidth <= 12
        ? parsed.strokeWidth
        : 3;
    return { color, strokeWidth };
  } catch {
    return { color: ANNOTATION_COLORS[0], strokeWidth: 3 };
  }
}

function savePrefs(color: string, strokeWidth: number): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({ color, strokeWidth }));
  } catch {
    // ignore
  }
}

function isPersistablePath(artifactPath?: string): artifactPath is string {
  return Boolean(artifactPath && !/^(?:data:|blob:|https?:)/i.test(artifactPath));
}

function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function getImageTransformCss(transform: ImageTransformState): string | undefined {
  const parts: string[] = [];
  if (transform.rotateDeg !== 0) parts.push(`rotate(${transform.rotateDeg}deg)`);
  if (transform.flipX) parts.push("scaleX(-1)");
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function useImageAnnotationSession(opts: {
  src: string;
  name: string;
  artifactPath?: string;
  kind: "image" | "svg";
  naturalWidth: number;
  naturalHeight: number;
  isEn: boolean;
  onCiteMedia?: (payload: { text: string; attachment?: ChatAttachment }) => void;
}) {
  const { src, name, artifactPath, kind, naturalWidth, naturalHeight, isEn, onCiteMedia } = opts;
  const storageKey = artifactPath || `${kind}:${name}`;
  const persistToServer = isPersistablePath(artifactPath);

  const [prefs] = useState(loadPrefs);
  const [annotateOpen, setAnnotateOpen] = useState(false);
  const [tool, setTool] = useState<ImageAnnotationTool>("pan");
  const [color, setColorState] = useState<string>(prefs.color);
  const [strokeWidth, setStrokeWidthState] = useState<number>(prefs.strokeWidth);
  const [history, setHistory] = useState<AnnotationHistoryState>(() => ({
    past: [],
    present: loadLocalMap()[storageKey] ?? [],
    future: [],
  }));
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [transform, setTransform] = useState<ImageTransformState>({ rotateDeg: 0, flipX: false });
  const [pixelGrid, setPixelGrid] = useState(false);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const latestKeyRef = useRef(storageKey);
  const naturalRef = useRef({ w: naturalWidth, h: naturalHeight });
  latestKeyRef.current = storageKey;
  naturalRef.current = { w: naturalWidth, h: naturalHeight };

  const flashToast = useCallback((msg: string, ms = 2400) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const setColor = useCallback(
    (next: string) => {
      setColorState(next);
      savePrefs(next, strokeWidth);
    },
    [strokeWidth],
  );

  const setStrokeWidth = useCallback(
    (next: number) => {
      setStrokeWidthState(next);
      savePrefs(color, next);
    },
    [color],
  );

  // Load persisted annotations when switching artifact
  useEffect(() => {
    const localInitial = loadLocalMap()[storageKey] ?? [];
    setHistory({ past: [], present: localInitial, future: [] });
    setHoveredId(null);
    setSelectedId(null);
    setTool("pan");
    setTransform({ rotateDeg: 0, flipX: false });
    setFingerprint(null);
    if (localInitial.length > 0) {
      setAnnotateOpen(true);
    }

    if (!persistToServer || !artifactPath) return;
    let cancelled = false;
    void api
      .getArtifactAnnotations(artifactPath)
      .then((res) => {
        if (cancelled || !res.ok || latestKeyRef.current !== storageKey) return;
        setFingerprint(res.currentFingerprint ?? null);
        const serverItems = deserializeAnnotationsFromServer(res.annotations || []);
        if (serverItems.length > 0) {
          setHistory({ past: [], present: serverItems, future: [] });
          saveLocalList(storageKey, serverItems);
          setAnnotateOpen(true);
        } else if (localInitial.length > 0) {
          // Migrate local-only annotations up to server once
          void api
            .saveArtifactAnnotations({
              path: artifactPath,
              kind,
              fingerprint: res.currentFingerprint ?? undefined,
              width: naturalRef.current.w || undefined,
              height: naturalRef.current.h || undefined,
              annotations: serializeAnnotationsToServer(localInitial, kind, res.currentFingerprint),
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        // Keep localStorage fallback silently when offline
      });
    return () => {
      cancelled = true;
    };
  }, [artifactPath, kind, persistToServer, storageKey]);

  const persistList = useCallback(
    (next: ImageAnnotationItem[], fpOverride?: string | null) => {
      saveLocalList(storageKey, next);
      if (!persistToServer || !artifactPath) return;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      const keyAtSchedule = storageKey;
      const fpToUse = fpOverride !== undefined ? fpOverride : fingerprint;
      saveTimerRef.current = window.setTimeout(() => {
        if (latestKeyRef.current !== keyAtSchedule) return;
        void api
          .saveArtifactAnnotations({
            path: artifactPath,
            kind,
            fingerprint: fpToUse ?? undefined,
            width: naturalRef.current.w || undefined,
            height: naturalRef.current.h || undefined,
            annotations: serializeAnnotationsToServer(next, kind, fpToUse),
          })
          .then((res) => {
            if (res.ok && latestKeyRef.current === keyAtSchedule && res.currentFingerprint) {
              setFingerprint(res.currentFingerprint);
            }
          })
          .catch(() => {});
      }, 280);
    },
    [artifactPath, fingerprint, kind, persistToServer, storageKey],
  );

  const commitAnnotations = useCallback(
    (next: ImageAnnotationItem[]) => {
      setHistory((prev) => pushAnnotationHistory(prev, next));
      if (next.length > 0) setAnnotateOpen(true);
      persistList(next);
    },
    [persistList],
  );

  const undo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const next = undoAnnotationHistory(prev);
      persistList(next.present);
      return next;
    });
  }, [persistList]);

  const redo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = redoAnnotationHistory(prev);
      persistList(next.present);
      return next;
    });
  }, [persistList]);

  const cycleStatus = useCallback(
    (id: string) => {
      const order: ImageAnnotationItem["status"][] = ["open", "pending_review", "resolved"];
      const next = history.present.map((a) => {
        if (a.id !== id) return a;
        const idx = order.indexOf(a.status);
        return {
          ...a,
          status: order[(idx + 1) % order.length],
          updatedAt: Date.now(),
        };
      });
      commitAnnotations(next);
    },
    [commitAnnotations, history.present],
  );

  const deleteItem = useCallback(
    (id: string) => {
      const next = history.present.filter((a) => a.id !== id);
      if (hoveredId === id) setHoveredId(null);
      if (selectedId === id) setSelectedId(null);
      commitAnnotations(next);
    },
    [commitAnnotations, history.present, hoveredId, selectedId],
  );

  const clearAll = useCallback(() => {
    if (history.present.length === 0) return;
    setHoveredId(null);
    setSelectedId(null);
    commitAnnotations([]);
  }, [commitAnnotations, history.present.length]);

  const migrateStale = useCallback(() => {
    const next = history.present.map((a) => ({
      ...a,
      stale: false,
      versionFingerprint: fingerprint ?? a.versionFingerprint,
      updatedAt: Date.now(),
    }));
    setHistory((prev) => pushAnnotationHistory(prev, next));
    persistList(next, fingerprint);
    flashToast(isEn ? "Migrated pins to current version" : "已迁移批注至当前版本");
  }, [fingerprint, flashToast, history.present, isEn, persistList]);

  const rotate = useCallback(() => {
    setTransform((t) => ({
      ...t,
      rotateDeg: ((t.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270,
    }));
  }, []);

  const toggleFlip = useCallback(() => {
    setTransform((t) => ({ ...t, flipX: !t.flipX }));
  }, []);

  const togglePixelGrid = useCallback(() => {
    setPixelGrid((v) => !v);
  }, []);

  const dispatchTextFallback = useCallback(
    (text: string) => {
      if (onCiteMedia) {
        onCiteMedia({ text });
      } else {
        window.dispatchEvent(
          new CustomEvent("tedcub:insert-composer-quote", { detail: { text } }),
        );
      }
    },
    [onCiteMedia],
  );

  const sendToAgent = useCallback(async () => {
    const annotations = history.present;
    if (annotations.length === 0 || sending) return;
    const text = formatImageAnnotationPayload({
      fileName: name,
      filePath: artifactPath,
      width: naturalWidth,
      height: naturalHeight,
      annotations,
      isEn,
    });
    if (!text) {
      flashToast(
        isEn ? "No unresolved annotations to send" : "没有待处理的批注可发送",
      );
      return;
    }
    setSending(true);
    try {
      const rendered = await renderAnnotatedImageBlob({
        src,
        annotations,
        transform,
      });
      const safeBase = name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/g, "_") || "image";
      const file = new File([rendered.blob], `${safeBase}_annotated.${rendered.ext}`, {
        type: rendered.mimeType,
      });
      const attachment = await api.uploadFile(file);
      if (onCiteMedia) {
        onCiteMedia({ text, attachment });
      } else {
        window.dispatchEvent(
          new CustomEvent("tedcub:insert-composer-quote", { detail: { text } }),
        );
      }
      flashToast(isEn ? "Sent annotated PNG + coordinates" : "已发送标注图与坐标清单");
    } catch (err) {
      // Fallback gracefully (e.g., CORS taint or >10MB upload error)
      dispatchTextFallback(text);
      const reason = (err as Error)?.message || "";
      flashToast(
        isEn
          ? `Sent coordinates only (${reason || "image export failed"})`
          : `已仅发送坐标清单（图片合成失败：${reason || "CORS/限制"}）`,
        3200,
      );
    } finally {
      setSending(false);
    }
  }, [
    artifactPath,
    dispatchTextFallback,
    flashToast,
    history.present,
    isEn,
    name,
    naturalHeight,
    naturalWidth,
    onCiteMedia,
    sending,
    src,
    transform,
  ]);

  const handleCropComplete = useCallback(
    async (region: { x: number; y: number; w: number; h: number }) => {
      if (sending) return;
      setSending(true);
      try {
        const { blob, pxRect } = await cropImageRegionToPng({ src, region });
        const safeBase = name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/g, "_") || "crop";
        const file = new File(
          [blob],
          `${safeBase}_crop_${pxRect.x}_${pxRect.y}.png`,
          { type: "image/png" },
        );
        const attachment = await api.uploadFile(file);
        const ref = artifactPath || name;
        const text = isEn
          ? `Zoomed crop from \`${ref}\` at (${pxRect.x}, ${pxRect.y}, ${pxRect.w}×${pxRect.h}px): `
          : `来自 \`${ref}\` 的局部放大裁剪图（${pxRect.x}, ${pxRect.y}, ${pxRect.w}×${pxRect.h}px）：`;
        if (onCiteMedia) {
          onCiteMedia({ text, attachment });
        } else {
          dispatchTextFallback(text);
        }
        setTool("pan");
        flashToast(
          isEn
            ? `Sent crop ${pxRect.w}×${pxRect.h}px`
            : `已发送局部裁片 ${pxRect.w}×${pxRect.h}px`,
        );
      } catch {
        flashToast(
          isEn ? "Failed to export crop region" : "局部裁剪导出失败（可能受跨域限制）",
          2800,
        );
      } finally {
        setSending(false);
      }
    },
    [artifactPath, dispatchTextFallback, flashToast, isEn, name, onCiteMedia, sending, src],
  );

  const handleColorPick = useCallback(
    (info: SampledColorInfo) => {
      void navigator.clipboard?.writeText(info.hex).catch(() => {});
      flashToast(
        `${info.hex} · ${info.rgb} · ${info.oklch}${isEn ? " (copied)" : "（已复制）"}`,
        3200,
      );
    },
    [flashToast, isEn],
  );

  const handleResolveElement = useCallback(
    async (id: string, u: number, v: number): Promise<string | null> => {
      try {
        const res = await api.resolveArtifactElement({ path: artifactPath, u, v });
        if (!res.ok) {
          flashToast(
            res.message ||
              (isEn ? "No semantic bridge target hit" : "未命中 3D 视口物体（需开启 Blender 桥接）"),
          );
          return null;
        }
        const parts: string[] = [];
        if (res.objectName) parts.push(`Obj: ${res.objectName}`);
        if (res.materialName) parts.push(`Mat: ${res.materialName}`);
        const semanticTarget = parts.join(" · ") || res.source || "hit";
        const next = history.present.map((a) =>
          a.id === id ? { ...a, semanticTarget, updatedAt: Date.now() } : a,
        );
        commitAnnotations(next);
        flashToast(`${isEn ? "Resolved" : "已反查"}: ${semanticTarget}`);
        return semanticTarget;
      } catch {
        flashToast(isEn ? "Element resolve failed" : "反查 3D 物体失败");
        return null;
      }
    },
    [artifactPath, commitAnnotations, flashToast, history.present, isEn],
  );

  const downloadPng = useCallback(async () => {
    try {
      const rendered = await renderAnnotatedImageBlob({
        src,
        annotations: history.present,
        transform,
      });
      const safeBase = name.replace(/\.[^.]+$/, "") || "image";
      triggerDownloadBlob(rendered.blob, `${safeBase}_annotated.${rendered.ext}`);
      flashToast(isEn ? "Downloaded annotated image" : "已下载合成标注图");
    } catch {
      flashToast(isEn ? "Download failed (CORS or canvas error)" : "导出 PNG 失败（可能受跨域限制）");
    }
  }, [flashToast, history.present, isEn, name, src, transform]);

  const copyMarkdown = useCallback(async () => {
    const md = formatImageAnnotationPayload({
      fileName: name,
      filePath: artifactPath,
      width: naturalWidth,
      height: naturalHeight,
      annotations: history.present,
      isEn,
      includeResolved: true,
    });
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      flashToast(isEn ? "Copied review Markdown" : "已复制评审 Markdown");
    } catch {
      flashToast(isEn ? "Clipboard copy failed" : "复制失败");
    }
  }, [artifactPath, flashToast, history.present, isEn, name, naturalHeight, naturalWidth]);

  const exportJson = useCallback(() => {
    const payload = {
      fileName: name,
      filePath: artifactPath ?? null,
      kind,
      width: naturalWidth,
      height: naturalHeight,
      fingerprint,
      exportedAt: new Date().toISOString(),
      annotations: history.present,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const safeBase = name.replace(/\.[^.]+$/, "") || "annotations";
    triggerDownloadBlob(blob, `${safeBase}_annotations.json`);
    flashToast(isEn ? "Exported JSON annotations" : "已导出 JSON 批注");
  }, [artifactPath, fingerprint, flashToast, history.present, isEn, kind, name, naturalHeight, naturalWidth]);

  const handleShortcutKey = useCallback(
    (e: KeyboardEvent | React.KeyboardEvent): boolean => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return false;
      }

      // Undo / Redo
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (history.past.length === 0 && history.future.length === 0) return false;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return true;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return false;

      if (e.key === "Escape" && tool !== "pan") {
        e.preventDefault();
        setTool("pan");
        return true;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
        e.preventDefault();
        deleteItem(selectedId);
        return true;
      }

      const keyMap: Record<string, ImageAnnotationTool> = {
        h: "pan",
        v: "select",
        p: "pin",
        r: "rect",
        o: "ellipse",
        a: "arrow",
        d: "freehand",
        t: "text",
        b: "blur",
        m: "measure",
        c: "crop",
        i: "eyedropper",
      };
      const lower = e.key.toLowerCase();
      if (lower in keyMap) {
        e.preventDefault();
        setAnnotateOpen(true);
        setTool(keyMap[lower]);
        return true;
      }
      return false;
    },
    [deleteItem, history.future.length, history.past.length, redo, selectedId, tool, undo],
  );

  const annotations = history.present;
  const unresolvedCount = useMemo(
    () => annotations.filter((a) => a.status !== "resolved").length,
    [annotations],
  );
  const staleCount = useMemo(
    () => annotations.filter((a) => a.stale).length,
    [annotations],
  );

  return {
    annotateOpen,
    setAnnotateOpen,
    tool,
    setTool,
    color,
    setColor,
    strokeWidth,
    setStrokeWidth,
    annotations,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    hoveredId,
    setHoveredId,
    selectedId,
    setSelectedId,
    sidebarOpen,
    setSidebarOpen,
    transform,
    pixelGrid,
    sending,
    toast,
    unresolvedCount,
    staleCount,
    commitAnnotations,
    undo,
    redo,
    cycleStatus,
    deleteItem,
    clearAll,
    migrateStale,
    rotate,
    toggleFlip,
    togglePixelGrid,
    sendToAgent,
    handleCropComplete,
    handleColorPick,
    handleResolveElement,
    downloadPng,
    copyMarkdown,
    exportJson,
    handleShortcutKey,
  };
}
