import { useCallback, useEffect, type Dispatch, type SetStateAction } from "react";
import { api } from "../api";

export interface LanGateState {
  checked: boolean;
  enabled: boolean;
  authenticated: boolean;
  isLoopback: boolean;
  pairing: boolean;
  errorMessage: string | null;
}

export interface UseLanGateOptions {
  isLocalHostOrigin: boolean;
  setLanGate: Dispatch<SetStateAction<LanGateState>>;
}

/**
 * LAN 门禁与配对引导域（自 App.tsx 1337-1408 整块外迁，P6-L）。
 * 含 checkLanGate / 启动检查与 401 监听两个 effect / handleSubmitLanPasscode；顺序与行为逐字保持。
 */
export function useLanGate(options: UseLanGateOptions) {
  const { isLocalHostOrigin, setLanGate } = options;

  const checkLanGate = useCallback(async () => {
    if (isLocalHostOrigin) return;
    const url = new URL(window.location.href);
    const pairToken = url.searchParams.get("pair")?.trim() || "";
    let pairError: string | null = null;

    if (pairToken) {
      setLanGate((prev) => ({ ...prev, pairing: true, errorMessage: null }));
      url.searchParams.delete("pair");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      try {
        await api.loginLan({ pairToken });
      } catch (err) {
        pairError = err instanceof Error ? err.message : String(err);
      }
    }

    try {
      const status = await api.getLanStatus();
      setLanGate({
        checked: true,
        enabled: status.enabled,
        authenticated: status.isLoopback || status.authenticated,
        isLoopback: status.isLoopback,
        pairing: false,
        errorMessage: pairError,
      });
    } catch (err) {
      setLanGate({
        checked: true,
        enabled: false,
        authenticated: false,
        isLoopback: false,
        pairing: false,
        errorMessage: pairError || (err instanceof Error ? err.message : String(err)),
      });
    }
  }, [isLocalHostOrigin]);

  useEffect(() => {
    void checkLanGate();
  }, [checkLanGate]);

  useEffect(() => {
    const onAuthRequired = () => {
      if (isLocalHostOrigin) return;
      setLanGate((prev) => ({
        ...prev,
        checked: true,
        authenticated: false,
        isLoopback: false,
        pairing: false,
      }));
    };
    window.addEventListener("tedcub:lan-auth-required", onAuthRequired);
    return () => window.removeEventListener("tedcub:lan-auth-required", onAuthRequired);
  }, [isLocalHostOrigin]);

  const handleSubmitLanPasscode = useCallback(
    async (passcode: string) => {
      try {
        await api.loginLan({ passcode });
        await checkLanGate();
      } catch (err) {
        setLanGate((prev) => ({
          ...prev,
          errorMessage: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [checkLanGate],
  );

  return { checkLanGate, handleSubmitLanPasscode };
}
