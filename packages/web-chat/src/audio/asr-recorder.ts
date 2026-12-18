export type AsrProviderId = "browser" | "tencent" | "xfyun" | "doubao";

export interface AsrRecorderCallbacks {
  onStatus?: (status: "connecting" | "recording" | "stopped") => void;
  onInterim?: (text: string) => void;
  onFinal?: (text: string) => void;
  onVolume?: (rms: number) => void;
  onError?: (message: string) => void;
}

export interface AsrRecorderOptions {
  provider: AsrProviderId;
  autoStopSilenceSec?: number;
  language?: string;
}

const PCM_WORKLET_CODE = `
class TedcubPcm16kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._targetSamples = 640; // 40ms @ 16kHz
    this._ratio = sampleRate / 16000;
    this._acc = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input || input.length === 0) return true;
    let sumSq = 0;
    for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
    const rms = Math.sqrt(sumSq / input.length);
    for (let i = 0; i < input.length; i++) {
      this._acc += 1;
      if (this._acc >= this._ratio) {
        this._acc -= this._ratio;
        const s = Math.max(-1, Math.min(1, input[i]));
        this._buffer.push(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff));
      }
    }
    if (this._buffer.length >= this._targetSamples) {
      const pcm = new Int16Array(this._buffer);
      this._buffer = [];
      this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor("tedcub-pcm16k-processor", TedcubPcm16kProcessor);
`;

function downsampleTo16kPcm(float32: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000;
  if (inputSampleRate === targetRate) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / targetRate;
  const newLength = Math.floor(float32.length / ratio);
  const out = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < float32.length; i++) {
      accum += float32[i];
      count++;
    }
    const sample = count > 0 ? Math.max(-1, Math.min(1, accum / count)) : 0;
    out[offsetResult] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

export class RealtimeAsrRecorder {
  private ws: WebSocket | null = null;
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletUrl: string | null = null;
  private legacyProcessorNode: ScriptProcessorNode | null = null;
  private recognition: any = null;
  private silenceTimer: number | null = null;
  private stopTimer: number | null = null;
  private lastVoiceTs = 0;
  private stopped = false;
  private stopping = false;

  constructor(
    private readonly options: AsrRecorderOptions,
    private readonly cb: AsrRecorderCallbacks,
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.stopping = false;
    this.cb.onStatus?.("connecting");
    if (this.options.provider === "browser") {
      this.startBrowserSpeech();
      return;
    }
    await this.startCloudProxyStream();
  }

  private startBrowserSpeech(): void {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      this.cb.onError?.(
        "当前运行环境不支持浏览器内置语音识别，请在「设置 → 通用 → 语音识别」配置腾讯云、讯飞或豆包实时语音 API。",
      );
      this.stop();
      return;
    }
    const rec = new SpeechRec();
    rec.lang = this.options.language || "zh-CN";
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => this.cb.onStatus?.("recording");
    rec.onresult = (event: any) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) {
          if (transcript.trim()) this.cb.onFinal?.(transcript.trim());
        } else {
          interim += transcript;
        }
      }
      this.cb.onInterim?.(interim);
    };
    rec.onerror = (event: any) => {
      if (event.error !== "aborted") {
        this.cb.onError?.(`浏览器语音识别失败：${event.error || "未知错误"}`);
      }
    };
    rec.onend = () => {
      this.finishStopped();
    };
    this.recognition = rec;
    try {
      rec.start();
    } catch (err) {
      this.cb.onError?.((err as Error)?.message || "启动浏览器语音识别失败");
      this.stop();
    }
  }

  private async startCloudProxyStream(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.cb.onError?.("当前环境无法访问麦克风，请检查系统麦克风权限。");
      this.stop();
      return;
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      this.cb.onError?.(`麦克风授权失败：${(err as Error)?.message || "用户拒绝"}`);
      this.stop();
      return;
    }

    if (this.stopped || this.stopping) {
      this.cleanupAudio();
      if (!this.stopped) this.finishStopped();
      return;
    }

    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${wsProto}//${window.location.host}/api/asr/stream?provider=${encodeURIComponent(this.options.provider)}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          text?: string;
          message?: string;
        };
        if (msg.type === "ready") {
          if (!this.stopping && !this.stopped) this.cb.onStatus?.("recording");
        } else if (msg.type === "interim" && typeof msg.text === "string") {
          this.cb.onInterim?.(msg.text);
        } else if (msg.type === "final" && typeof msg.text === "string") {
          this.cb.onInterim?.("");
          this.cb.onFinal?.(msg.text);
        } else if (msg.type === "error") {
          this.cb.onError?.(msg.message || "语音识别出错");
          this.stop();
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      this.cb.onError?.("无法连接本地语音识别代理服务，请确认 Tedcub 核心服务已运行。");
      this.stop();
    };

    ws.onclose = () => {
      this.finishStopped();
    };

    ws.onopen = async () => {
      if (this.stopped) return;
      if (this.stopping) {
        // The user ended input while the handshake was still in flight.
        try {
          ws.close();
        } catch {
          this.finishStopped();
        }
        return;
      }
      if (!this.mediaStream) {
        this.finishStopped();
        return;
      }
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      this.audioCtx = ctx;
      const source = ctx.createMediaStreamSource(this.mediaStream);
      this.lastVoiceTs = Date.now();

      const silenceLimitMs = Math.max(2, this.options.autoStopSilenceSec ?? 5) * 1000;
      this.silenceTimer = window.setInterval(() => {
        if (!this.stopped && Date.now() - this.lastVoiceTs > silenceLimitMs) {
          this.stop();
        }
      }, 500);

      // Prefer modern AudioWorkletNode off-main-thread PCM resampling.
      if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        try {
          const blob = new Blob([PCM_WORKLET_CODE], { type: "application/javascript" });
          const url = URL.createObjectURL(blob);
          this.workletUrl = url;
          await ctx.audioWorklet.addModule(url);
          if (this.stopped || this.stopping || !this.mediaStream) return;
          const node = new AudioWorkletNode(ctx, "tedcub-pcm16k-processor");
          this.workletNode = node;
          node.port.onmessage = (ev) => {
            if (this.stopped || this.stopping || ws.readyState !== WebSocket.OPEN) return;
            const { pcm, rms } = ev.data as { pcm: ArrayBuffer; rms: number };
            this.cb.onVolume?.(rms);
            if (rms > 0.012) this.lastVoiceTs = Date.now();
            ws.send(pcm);
          };
          source.connect(node);
          node.connect(ctx.destination);
          return;
        } catch {
          // Fall through to the legacy processor only if AudioWorklet init fails.
          if (this.stopped || this.stopping || !this.mediaStream) return;
        }
      }

      const processor = ctx.createScriptProcessor(4096, 1, 1);
      this.legacyProcessorNode = processor;
      processor.onaudioprocess = (e) => {
        if (this.stopped || this.stopping || ws.readyState !== WebSocket.OPEN) return;
        const input = e.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / input.length);
        this.cb.onVolume?.(rms);
        if (rms > 0.012) {
          this.lastVoiceTs = Date.now();
        }
        const pcm16 = downsampleTo16kPcm(input, ctx.sampleRate);
        ws.send(pcm16.buffer);
      };

      source.connect(processor);
      processor.connect(ctx.destination);
    };
  }

  private cleanupAudio(): void {
    if (this.silenceTimer !== null) {
      window.clearInterval(this.silenceTimer);
      this.silenceTimer = null;
    }
    try {
      this.workletNode?.disconnect();
    } catch {
      // ignore
    }
    this.workletNode = null;
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    try {
      this.legacyProcessorNode?.disconnect();
    } catch {
      // ignore
    }
    this.legacyProcessorNode = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
  }

  /**
   * Terminal transition. Safe to call from onend/onclose/onerror/timers multiple times;
   * emits `stopped` exactly once, and only after the provider had its chance to deliver
   * the final transcript for the audio that was sent before `stop()`.
   */
  private finishStopped(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopping = false;
    if (this.stopTimer !== null) {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.recognition = null;
    this.cleanupAudio();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.cb.onStatus?.("stopped");
  }

  stop(): void {
    if (this.stopped || this.stopping) return;
    this.stopping = true;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        this.finishStopped();
        return;
      }
      // Browser engines emit their pending final results before `onend`; give them a
      // bounded window in case an engine never fires it after stop().
      this.stopTimer = window.setTimeout(() => this.finishStopped(), 3000);
      return;
    }
    this.cleanupAudio();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: "stop" }));
        }
      } catch {
        // ignore
      }
      // Keep the socket open long enough to receive the provider's tail/final frames.
      // Normal completion arrives via ws.onclose ("closed" from the proxy); this is the
      // hard upper bound for slow or unresponsive upstreams.
      this.stopTimer = window.setTimeout(() => {
        const ws = this.ws;
        if (ws) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
        this.finishStopped();
      }, 2600);
      return;
    }
    this.finishStopped();
  }
}
