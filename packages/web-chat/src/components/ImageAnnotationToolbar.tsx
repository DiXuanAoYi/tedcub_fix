import React from "react";
import {
  ArrowUpRight,
  Circle,
  Crop,
  EyeOff,
  FlipHorizontal2,
  Grid3x3,
  Hand,
  MapPin,
  MousePointer2,
  PanelRight,
  Pencil,
  Pipette,
  Redo2,
  RotateCw,
  Ruler,
  Send,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import {
  ANNOTATION_COLORS,
  ANNOTATION_STROKE_WIDTHS,
  type ImageAnnotationTool,
} from "../utils/image-annotations";

export interface ImageAnnotationToolbarProps {
  tool: ImageAnnotationTool;
  onToolChange: (tool: ImageAnnotationTool) => void;
  color: string;
  onColorChange: (color: string) => void;
  strokeWidth: number;
  onStrokeWidthChange: (w: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onRotate: () => void;
  flipX: boolean;
  onToggleFlip: () => void;
  pixelGrid: boolean;
  onTogglePixelGrid: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  unresolvedCount: number;
  totalCount: number;
  sending: boolean;
  canSend: boolean;
  onClearAll?: () => void;
  onSend: () => void;
  isEn: boolean;
}

const TOOL_ITEMS: Array<{
  id: ImageAnnotationTool;
  icon: React.ComponentType<{ className?: string }>;
  zh: string;
  en: string;
  keyHint: string;
}> = [
  { id: "pan", icon: Hand, zh: "平移/缩放", en: "Pan/Zoom", keyHint: "H" },
  { id: "select", icon: MousePointer2, zh: "点选元素/移动变换", en: "Pick Element / Transform", keyHint: "V" },
  { id: "pin", icon: MapPin, zh: "编号针", en: "Pin", keyHint: "P" },
  { id: "rect", icon: Square, zh: "矩形框", en: "Rect", keyHint: "R" },
  { id: "ellipse", icon: Circle, zh: "椭圆", en: "Ellipse", keyHint: "O" },
  { id: "arrow", icon: ArrowUpRight, zh: "箭头", en: "Arrow", keyHint: "A" },
  { id: "freehand", icon: Pencil, zh: "画笔", en: "Brush", keyHint: "D" },
  { id: "text", icon: Type, zh: "文字", en: "Text", keyHint: "T" },
  { id: "blur", icon: EyeOff, zh: "马赛克", en: "Redact", keyHint: "B" },
  { id: "measure", icon: Ruler, zh: "测量", en: "Measure", keyHint: "M" },
  { id: "crop", icon: Crop, zh: "裁剪发送", en: "Crop", keyHint: "C" },
  { id: "eyedropper", icon: Pipette, zh: "吸管取色", en: "Eyedropper", keyHint: "I" },
];

export function ImageAnnotationToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  strokeWidth,
  onStrokeWidthChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onRotate,
  flipX,
  onToggleFlip,
  pixelGrid,
  onTogglePixelGrid,
  sidebarOpen,
  onToggleSidebar,
  unresolvedCount,
  totalCount,
  sending,
  canSend,
  onClearAll,
  onSend,
  isEn,
}: ImageAnnotationToolbarProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-slate-200/80 bg-white/95 px-2 py-1 text-[11px] text-slate-600 shadow-2xs">
      {/* Tools */}
      <div className="flex flex-wrap items-center gap-0.5">
        {TOOL_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = tool === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onToolChange(item.id)}
              title={`${isEn ? item.en : item.zh} (${item.keyHint})`}
              aria-label={isEn ? item.en : item.zh}
              aria-pressed={active}
              className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition ${
                active
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          );
        })}

        <span className="mx-1 h-4 w-px bg-slate-200" />

        {/* Colors */}
        <div className="flex items-center gap-1 px-0.5">
          {ANNOTATION_COLORS.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => onColorChange(hex)}
              title={hex}
              aria-label={`Color ${hex}`}
              className={`h-3.5 w-3.5 cursor-pointer rounded-full border transition ${
                color === hex ? "scale-125 border-slate-900 ring-1 ring-slate-900/30" : "border-white shadow-2xs hover:scale-110"
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>

        <span className="mx-1 h-4 w-px bg-slate-200" />

        {/* Stroke widths */}
        <div className="flex items-center gap-0.5">
          {ANNOTATION_STROKE_WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => onStrokeWidthChange(w)}
              title={isEn ? `Stroke ${w}px` : `线宽 ${w}px`}
              className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded transition ${
                strokeWidth === w ? "bg-slate-200 text-slate-900" : "hover:bg-slate-100"
              }`}
            >
              <span
                className="rounded-full bg-current"
                style={{ width: Math.min(12, w + 3), height: Math.min(12, w + 3) }}
              />
            </button>
          ))}
        </div>
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title={isEn ? "Undo (Cmd/Ctrl+Z)" : "撤销 (Cmd/Ctrl+Z)"}
          aria-label={isEn ? "Undo" : "撤销"}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title={isEn ? "Redo (Cmd/Ctrl+Shift+Z)" : "重做 (Cmd/Ctrl+Shift+Z)"}
          aria-label={isEn ? "Redo" : "重做"}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-slate-200" />

        <button
          type="button"
          onClick={onRotate}
          title={isEn ? "Rotate 90° CW" : "顺时针旋转 90°"}
          aria-label={isEn ? "Rotate" : "旋转"}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleFlip}
          title={isEn ? "Flip horizontal" : "水平翻转"}
          aria-label={isEn ? "Flip horizontal" : "水平翻转"}
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition ${
            flipX ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <FlipHorizontal2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onTogglePixelGrid}
          title={isEn ? "Toggle pixel rendering grid" : "像素网格 / 最近邻渲染"}
          aria-label={isEn ? "Pixel grid" : "像素网格"}
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition ${
            pixelGrid ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Grid3x3 className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-slate-200" />

        {onClearAll && (
          <button
            type="button"
            disabled={totalCount === 0}
            onClick={onClearAll}
            title={isEn ? "Clear all annotations (undoable)" : "清空全部标注（可撤销）"}
            aria-label={isEn ? "Clear all annotations" : "清空全部标注"}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-slate-600 transition hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden min-[640px]:inline text-[10.5px] font-medium">
              {isEn ? "Clear" : "清空"}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleSidebar}
          title={isEn ? "Toggle annotation list" : "展开/收起批注清单"}
          className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 font-medium transition ${
            sidebarOpen ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
          }`}
        >
          <PanelRight className="h-3 w-3" />
          <span className="font-mono text-[10px]">
            {unresolvedCount > 0 ? unresolvedCount : totalCount}
          </span>
        </button>

        {canSend && (
          <button
            type="button"
            disabled={sending || totalCount === 0}
            onClick={onSend}
            title={isEn ? "Send annotated PNG + coordinates to chat" : "发送带标注合成图 + 坐标清单到对话"}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-blue-600 px-2 font-medium text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Send className="h-3 w-3" />
            <span className="hidden min-[520px]:inline">
              {sending ? (isEn ? "Sending…" : "发送中") : isEn ? "Send" : "发送"}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
