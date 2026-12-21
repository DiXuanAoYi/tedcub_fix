import React, { useMemo, useState } from "react";
import { Code2, List, Subtitles } from "lucide-react";
import { parseSubtitles } from "../utils/subtitles";
import { formatPreciseTime } from "../utils/media-citation";

export function SubtitleFilePreview({
  name,
  content,
  isEn,
}: {
  name: string;
  content: string;
  isEn: boolean;
}) {
  const [rawMode, setRawMode] = useState(false);
  const cues = useMemo(() => parseSubtitles(content), [content]);

  return (
    <div className="min-h-[calc(100%+1px)] p-4">
      <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-[11.5px] shadow-xs">
        <div className="flex min-w-0 items-center gap-2 text-slate-700">
          <Subtitles className="h-4 w-4 shrink-0 text-blue-600" />
          <span className="truncate font-medium">{name}</span>
          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
            {isEn ? `${cues.length} cues` : `${cues.length} 条字幕`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setRawMode((v) => !v)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          {rawMode ? <List className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
          <span>{rawMode ? (isEn ? "Timeline View" : "时间轴视图") : isEn ? "Raw Text" : "查看原文"}</span>
        </button>
      </div>

      {rawMode || cues.length === 0 ? (
        <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-[12px] leading-[1.7] text-slate-700">
            {content}
          </pre>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {cues.map((cue, idx) => (
            <div key={cue.id} className="flex items-start gap-3 px-3.5 py-2.5 text-[12.5px]">
              <div className="w-28 shrink-0 pt-0.5 font-mono text-[10.5px] tabular-nums text-slate-400">
                <span className="mr-1 text-slate-300">#{idx + 1}</span>
                {formatPreciseTime(cue.startSec)}
                <div className="pl-5 text-[10px] text-slate-300">→ {formatPreciseTime(cue.endSec)}</div>
              </div>
              <div className="min-w-0 flex-1 whitespace-pre-wrap leading-relaxed text-slate-800">
                {cue.text}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
