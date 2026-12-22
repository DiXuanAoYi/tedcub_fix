import { useCallback, useEffect, useState } from "react";
import {
  getNextStepMode,
  getNextStepModelOverride,
  isNextStepEnabled,
  setNextStepEnabled as persistNextStepEnabled,
  setNextStepMode as persistNextStepMode,
  setNextStepModelOverride as persistNextStepModelOverride,
  subscribeNextStepPrefs,
  type NextStepMode,
  type NextStepModelOverride,
} from "../utils/next-step-prefs";

/** 「回复后推荐下一步」偏好：设置面板与聊天气泡内的开关、模式与轻量副模型实时同步。 */
export function useNextStepPrefs() {
  const [enabled, setEnabledState] = useState<boolean>(() => isNextStepEnabled());
  const [mode, setModeState] = useState<NextStepMode>(() => getNextStepMode());
  const [modelOverride, setModelOverrideState] = useState<NextStepModelOverride | null>(() =>
    getNextStepModelOverride(),
  );

  useEffect(() => {
    const sync = () => {
      setEnabledState(isNextStepEnabled());
      setModeState(getNextStepMode());
      setModelOverrideState(getNextStepModelOverride());
    };
    sync();
    return subscribeNextStepPrefs(sync);
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    persistNextStepEnabled(next);
    setEnabledState(next);
  }, []);

  const setMode = useCallback((next: NextStepMode) => {
    persistNextStepMode(next);
    setModeState(next);
  }, []);

  const setModelOverride = useCallback((next: NextStepModelOverride | null) => {
    persistNextStepModelOverride(next);
    setModelOverrideState(next);
  }, []);

  return { enabled, mode, modelOverride, setEnabled, setMode, setModelOverride };
}
