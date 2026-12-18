/**
 * Creates a watchdog-wrapped reader.read() for Server-Sent Events streams.
 * The server emits `: ping\n\n` every 10s; if zero bytes arrive within `timeoutMs`,
 * the underlying TCP connection is treated as dead/half-open and cancelled immediately.
 */
export function createSseReadWatchdog(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 35_000,
): () => Promise<ReadableStreamReadResult<Uint8Array>> {
  return () =>
    new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        void reader.cancel().catch(() => {});
        reject(
          new Error(
            `网络连接中断或长时间无心跳响应（${Math.round(timeoutMs / 1000)}s），已自动断开，请检查网络后重试`,
          ),
        );
      }, timeoutMs);
      reader
        .read()
        .then((res) => {
          window.clearTimeout(timer);
          resolve(res);
        })
        .catch((err) => {
          window.clearTimeout(timer);
          reject(err);
        });
    });
}
