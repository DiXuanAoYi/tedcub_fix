export interface AsrStreamCallbacks {
  onReady: () => void;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

export interface AsrUpstreamSession {
  sendPcmChunk(pcm16kMono: Buffer): void;
  finish(): void;
  close(): void;
}
