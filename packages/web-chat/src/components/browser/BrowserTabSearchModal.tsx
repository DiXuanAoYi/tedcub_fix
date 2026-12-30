import React from "react";
import type { BrowserTabRecord } from "../../utils/browser-tabs";
import { BrowserCommandPalette } from "./BrowserCommandPalette";

interface BrowserTabSearchModalProps {
  open: boolean;
  isEn: boolean;
  tabs: BrowserTabRecord[];
  activeTabId: string;
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

/**
 * Thin compatibility wrapper delegating Ctrl+Shift+A tab search into the unified
 * BrowserCommandPalette in "tab" mode.
 */
export function BrowserTabSearchModal({
  open,
  isEn,
  tabs,
  activeTabId,
  onClose,
  onSelectTab,
  onCloseTab,
}: BrowserTabSearchModalProps) {
  return (
    <BrowserCommandPalette
      open={open}
      isEn={isEn}
      tabs={tabs}
      activeTabId={activeTabId}
      bookmarks={[]}
      history={[]}
      initialCategory="tab"
      onClose={onClose}
      onSelectTab={onSelectTab}
      onCloseTab={onCloseTab}
      onOpenUrl={() => {}}
      onNewTab={() => {}}
      onOpenPowerStudio={() => {}}
      onExportMarkdown={() => {}}
      onExportPdf={() => {}}
      onToggleBilingualTranslate={() => {}}
      onTriggerVideoPip={() => {}}
      onSaveReadLater={() => {}}
    />
  );
}
