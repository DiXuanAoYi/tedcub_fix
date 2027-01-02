import { useEffect, useState } from "react";
import { api, type CliProviderAccountsPublicState, type VirtualRoom } from "../api";

/** Room-level external CLI account binding ("one room, one account"). */
export function RoomCliAccountSelect({
  provider,
  roomId,
  roomPreferredLlm,
  isZh,
  onRoomUpdated,
}: {
  provider: string;
  roomId?: string;
  roomPreferredLlm?: {
    mode: string;
    model: string;
    accountId?: string;
    reasoningEffort?: import("../api").ReasoningEffort;
    fastMode?: boolean;
  } | null;
  isZh: boolean;
  onRoomUpdated?: (room: VirtualRoom) => void;
}) {
  const [state, setState] = useState<CliProviderAccountsPublicState | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bound = roomPreferredLlm?.mode === provider;
  const value = bound ? roomPreferredLlm?.accountId || "" : "";

  useEffect(() => {
    let alive = true;
    setErrorMsg(null);
    api
      .getCliAccounts(provider)
      .then((r) => alive && setState(r.providers[0] ?? null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [provider]);

  if (!roomId || !state || state.accounts.filter((a) => a.enabled).length < 2) return null;

  return (
    <div className="mb-1.5 rounded-xl bg-slate-50 px-2.5 py-1.5 text-[10.5px] text-slate-600">
      <div className="flex items-center justify-between gap-2">
        <span>{isZh ? "本房间账号" : "Room account"}</span>
        <select
          value={value}
          disabled={saving || !bound}
          title={bound ? undefined : isZh ? "请先为本房间选用该通道的模型" : "Pick a model on this channel for the room first"}
          onChange={async (e) => {
            if (!roomPreferredLlm) return;
            setSaving(true);
            setErrorMsg(null);
            try {
              const res = await api.updateRoom(roomId, {
                preferredLlm: {
                  mode: roomPreferredLlm.mode,
                  model: roomPreferredLlm.model,
                  ...(e.target.value ? { accountId: e.target.value } : {}),
                  ...(roomPreferredLlm.reasoningEffort
                    ? { reasoningEffort: roomPreferredLlm.reasoningEffort }
                    : {}),
                  ...(typeof roomPreferredLlm.fastMode === "boolean"
                    ? { fastMode: roomPreferredLlm.fastMode }
                    : {}),
                },
              });
              if (res?.room) {
                onRoomUpdated?.(res.room);
              }
            } catch (err) {
              setErrorMsg((err as Error)?.message || (isZh ? "账号绑定失败" : "Failed to bind account"));
            } finally {
              setSaving(false);
            }
          }}
          className="max-w-[60%] rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10.5px]"
        >
          <option value="">{isZh ? "跟随全局主账号" : "Follow global active"}</option>
          {state.accounts
            .filter((a) => a.enabled)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
        </select>
      </div>
      {errorMsg && (
        <div className="mt-1 text-[10px] text-rose-600">{errorMsg}</div>
      )}
    </div>
  );
}
