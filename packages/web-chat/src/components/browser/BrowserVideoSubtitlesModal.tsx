import React, { useMemo, useState } from "react";
import { Copy, Download, Film, Loader2, Search, Send, X } from "lucide-react";

export interface VideoSubtitleCue {
  start: number;
  end?: number;
  text: string;
}

export interface VideoSubtitleTrack {
  label: string;
  lang: string;
  url: string;
}

export interface VideoSubtitlesPanelState {
  tabId: string;
  title: string;
  url: string;
  pipMode: string;
  duration: number;
  cues: VideoSubtitleCue[];
  trackUrls: VideoSubtitleTrack[];
  activeTrackUrl: string;
  loadingTrack: boolean;
}

export interface BrowserVideoSubtitlesModalProps {
  state: VideoSubtitlesPanelState | null;
  isEn: boolean;
  onClose: () => void;
  onSelectTrack: (trackUrl: string) => void;
  onSeek: (seconds: number) => void;
  onSendToAi?: (text: string) => void;
  onNotify?: (msg: string) => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(rem).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatSrtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = String(Math.floor(s / 3600)).padStart(2, "0");
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const rem = String(s % 60).padStart(2, "0");
  return `${h}:${m}:${rem},000`;
}

export const BrowserVideoSubtitlesModal: React.FC<BrowserVideoSubtitlesModalProps> = ({
  state,
  isEn,
  onClose,
  onSelectTrack,
  onSeek,
  onSendToAi,
  onNotify,
}) => {
  const [query, setQuery] = useState("");

  const filteredCues = useMemo(() => {
    if (!state) return [];
    const q = query.trim().toLowerCase();
    if (!q) return state.cues;
    return state.cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [state, query]);

  if (!state) return null;

  const plainText = state.cues.map((c) => `[${formatTime(c.start)}] ${c.text}`).join("\n");

  const handleDownloadSrt = () => {
    if (state.cues.length === 0) return;
    const srt = state.cues
      .map((c, idx) => {
        const end = c.end && c.end > c.start ? c.end : c.start + 3;
        return `${idx + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(end)}\n${c.text}\n`;
      })
      .join("\n");
    const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = (state.title || "subtitles").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60);
    a.href = url;
    a.download = `${safeName}.srt`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.(isEn ? "Downloaded .srt subtitles" : "已下载 .srt 字幕文件");
  };

  return (
    <div
      className="fixed inset-0 z-[114] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-tedcub-cutout="true"
        className="flex h-[min(74vh,620px)] w-[min(680px,94vw)] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--tc-surface-elevated)",
          borderColor: "var(--tc-border)",
          color: "var(--tc-ink)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-2.5"
          style={{ borderColor: "var(--tc-border)" }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Film className="h-4 w-4 shrink-0 text-indigo-500" />
            <span className="truncate text-[13px] font-semibold">
              {isEn ? "Video PiP & Subtitle Extractor" : "视频画中画 (PiP) 与字幕提取"}
            </span>
            <span className="shrink-0 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10.5px] font-medium text-indigo-500">
              {state.cues.length} {isEn ? "cues" : "条字幕"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Track selector & search */}
        <div
          className="flex flex-wrap items-center gap-2 border-b px-4 py-2"
          style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
        >
          {state.trackUrls.length > 0 && (
            <select
              value={state.activeTrackUrl}
              onChange={(e) => onSelectTrack(e.target.value)}
              className="max-w-[200px] rounded-lg border bg-transparent px-2 py-1 text-[11.5px] outline-none"
              style={{ borderColor: "var(--tc-border)" }}
            >
              {state.trackUrls.map((t, i) => (
                <option key={`${t.url}-${i}`} value={t.url}>
                  {t.label || t.lang || `Track ${i + 1}`}
                </option>
              ))}
            </select>
          )}
          <div
            className="flex min-w-[160px] flex-1 items-center gap-1.5 rounded-lg border px-2 py-1"
            style={{ borderColor: "var(--tc-border)" }}
          >
            <Search className="h-3.5 w-3.5 opacity-55" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isEn ? "Filter subtitles..." : "搜索字幕关键词..."}
              className="w-full bg-transparent text-[11.5px] outline-none"
            />
          </div>
          <button
            type="button"
            disabled={state.cues.length === 0}
            onClick={() => {
              void navigator.clipboard?.writeText(plainText);
              onNotify?.(isEn ? "Copied subtitles to clipboard" : "字幕已复制到剪贴板");
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2 py-1 text-[11px] disabled:opacity-40"
          >
            <Copy className="h-3 w-3" /> {isEn ? "Copy" : "复制"}
          </button>
          <button
            type="button"
            disabled={state.cues.length === 0}
            onClick={handleDownloadSrt}
            className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2 py-1 text-[11px] disabled:opacity-40"
          >
            <Download className="h-3 w-3" /> SRT
          </button>
          {onSendToAi && (
            <button
              type="button"
              disabled={state.cues.length === 0}
              onClick={() => {
                onSendToAi(
                  `请帮我基于以下视频字幕时间轴总结核心内容、关键论点与时间节点：\n标题：${state.title}\n链接：${state.url}\n\n${plainText.slice(0, 12000)}`,
                );
                onClose();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40"
            >
              <Send className="h-3 w-3" /> {isEn ? "Send to AI" : "发给 AI 总结"}
            </button>
          )}
        </div>

        {/* Cue list */}
        <div className="flex-1 overflow-y-auto p-3 text-[12px]">
          {state.loadingTrack ? (
            <div className="flex items-center justify-center gap-2 py-12 opacity-70">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{isEn ? "Loading subtitle track..." : "正在拉取并解析字幕轨道..."}</span>
            </div>
          ) : filteredCues.length === 0 ? (
            <div className="py-12 text-center opacity-65">
              {state.cues.length === 0
                ? isEn
                  ? "No embedded subtitle track found for this video. Floating PiP player is active on the page."
                  : "当前视频未暴露内置字幕轨道（页内悬浮画中画已生效；如播放器的 CC 字幕已开启可再次点击抓取）。"
                : isEn
                  ? "No matching subtitle lines."
                  : "未匹配到包含该关键词的字幕。"}
            </div>
          ) : (
            <div className="space-y-1">
              {filteredCues.map((cue, idx) => (
                <button
                  key={`${cue.start}-${idx}`}
                  type="button"
                  onClick={() => onSeek(cue.start)}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-indigo-500/10"
                >
                  <span className="shrink-0 rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-indigo-500">
                    {formatTime(cue.start)}
                  </span>
                  <span className="leading-relaxed opacity-90">{cue.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
