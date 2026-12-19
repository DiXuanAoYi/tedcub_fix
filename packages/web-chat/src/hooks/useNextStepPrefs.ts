import { useCallback, useEffect, useState } from "react";
import {
  getNextStepMode,
  isNextStepEnabled,
  setNextStepEnabled as persistNextStepEnabled,
  setNextStepMode as persistNextStepMode,
  subscribeNextStepPrefs,
  type NextStepMode,
} from "../utils/next-step-prefs";

/** 「回复后推荐下一步」偏好：设置面板与聊天气泡内的开关实时同步。 */
export function useNextStepPrefs() {
  const [enabled, setEnabledState] = useState<boolean>(() => isNextStepEnabled());
  const [mode, setModeState] = useState<NextStepMode>(() => getNextStepMode());

  useEffect(() => {
    const sync = () => {
      setEnabledState(isNextStepEnabled());
      setModeState(getNextStepMode());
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

  return { enabled, mode, setEnabled, setMode };
}
