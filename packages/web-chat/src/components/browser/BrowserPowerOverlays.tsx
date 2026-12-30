import React from "react";
import type { PowerStudioTabId } from "./BrowserPowerStudioModal";
import type { VideoSubtitlesPanelState } from "./BrowserVideoSubtitlesModal";
import type {
  BrowserSpaceRecord,
  BrowserTabGroupColor,
  BrowserTabGroupRecord,
  BrowserTabRecord,
} from "../../utils/browser-tabs";
import type { BrowserBookmarkRecord } from "../../utils/browser-bookmarks";
import type { BrowserHistoryEntry } from "../../utils/browser-history";

const LazyBrowserCommandPalette = React.lazy(() =>
  import("./BrowserCommandPalette").then((m) => ({ default: m.BrowserCommandPalette })),
);
const LazyBrowserPowerStudioModal = React.lazy(() =>
  import("./BrowserPowerStudioModal").then((m) => ({ default: m.BrowserPowerStudioModal })),
);
const LazyBrowserVideoSubtitlesModal = React.lazy(() =>
  import("./BrowserVideoSubtitlesModal").then((m) => ({ default: m.BrowserVideoSubtitlesModal })),
);

export interface BrowserPowerOverlaysProps {
  isEn: boolean;
  tabs: BrowserTabRecord[];
  activeTab: BrowserTabRecord;
  groups: BrowserTabGroupRecord[];
  bookmarks: BrowserBookmarkRecord[];
  history: BrowserHistoryEntry[];
  commandPaletteOpen: boolean;
  powerStudioOpen: boolean;
  powerStudioTab: PowerStudioTabId;
  onCloseCommandPalette: () => void;
  onClosePowerStudio: () => void;
  onOpenPowerStudio: (tab?: PowerStudioTabId) => void;
  onSelectTab: (tabId: string) => void;
  onOpenUrl: (url: string, background?: boolean) => void;
  onNewTab: () => void;
  onExecInTab: (tabId: string, script: string) => Promise<unknown>;
  onSendToAi?: (text: string) => void;
  onExportMarkdown: () => void;
  onExportPdf: () => void;
  onToggleBilingualTranslate: () => void;
  onTriggerVideoPip: () => void;
  videoSubtitlesState?: VideoSubtitlesPanelState | null;
  onCloseVideoSubtitles?: () => void;
  onSelectSubtitleTrack?: (trackUrl: string) => void;
  onSeekVideo?: (seconds: number) => void;
  onSaveReadLater: () => void;
  onCreateGroup: (tabIds: string[], title: string, color: BrowserTabGroupColor) => void;
  onUngroup: (groupId: string) => void;
  onRestoreSpace: (space: BrowserSpaceRecord) => void;
  onBatchSleep: (tabIds: string[]) => void;
  onBatchClose: (tabIds: string[]) => void;
  onNotify: (msg: string) => void;
}

export const BrowserPowerOverlays: React.FC<BrowserPowerOverlaysProps> = (p) => (
  <React.Suspense fallback={null}>
    {p.commandPaletteOpen && (
      <LazyBrowserCommandPalette
        open={p.commandPaletteOpen}
        isEn={p.isEn}
        tabs={p.tabs}
        activeTabId={p.activeTab.id}
        bookmarks={p.bookmarks}
        history={p.history}
        onClose={p.onCloseCommandPalette}
        onSelectTab={p.onSelectTab}
        onOpenUrl={p.onOpenUrl}
        onNewTab={p.onNewTab}
        onOpenPowerStudio={(t) => p.onOpenPowerStudio((t as PowerStudioTabId) || "adblock")}
        onExportMarkdown={p.onExportMarkdown}
        onExportPdf={p.onExportPdf}
        onToggleBilingualTranslate={p.onToggleBilingualTranslate}
        onTriggerVideoPip={p.onTriggerVideoPip}
        onSaveReadLater={p.onSaveReadLater}
      />
    )}
    {p.powerStudioOpen && (
      <LazyBrowserPowerStudioModal
        open={p.powerStudioOpen}
        initialTab={p.powerStudioTab}
        isEn={p.isEn}
        tabs={p.tabs}
        activeTab={p.activeTab}
        groups={p.groups}
        onClose={p.onClosePowerStudio}
        onSelectTab={p.onSelectTab}
        onOpenUrl={p.onOpenUrl}
        onExecInTab={p.onExecInTab}
        onSendToAi={p.onSendToAi}
        onCreateGroup={p.onCreateGroup}
        onUngroup={p.onUngroup}
        onRestoreSpace={p.onRestoreSpace}
        onBatchSleep={p.onBatchSleep}
        onBatchClose={p.onBatchClose}
        onNotify={p.onNotify}
      />
    )}
    {p.videoSubtitlesState && (
      <LazyBrowserVideoSubtitlesModal
        state={p.videoSubtitlesState}
        isEn={p.isEn}
        onClose={() => p.onCloseVideoSubtitles?.()}
        onSelectTrack={(url) => p.onSelectSubtitleTrack?.(url)}
        onSeek={(sec) => p.onSeekVideo?.(sec)}
        onSendToAi={p.onSendToAi}
        onNotify={p.onNotify}
      />
    )}
  </React.Suspense>
);
