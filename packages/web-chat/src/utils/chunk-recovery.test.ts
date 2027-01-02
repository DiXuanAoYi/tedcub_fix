import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attemptChunkAutoReload,
  isDynamicImportChunkError,
  type ChunkReloadStorageLike,
} from "./chunk-recovery";

function createMemoryStorage(): ChunkReloadStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe("chunk-recovery", () => {
  it("recognizes Vite/Chromium/Safari/Webpack dynamic import chunk errors", () => {
    assert.equal(
      isDynamicImportChunkError(
        new TypeError("Failed to fetch dynamically imported module: http://127.0.0.1:3789/assets/BrowserPaneTab-abc.js"),
      ),
      true,
    );
    assert.equal(
      isDynamicImportChunkError(new Error("Importing a module script failed.")),
      true,
    );
    assert.equal(
      isDynamicImportChunkError(new Error("Unable to preload CSS for /assets/Settings-123.css")),
      true,
    );
    assert.equal(
      isDynamicImportChunkError({ name: "ChunkLoadError", message: "Loading chunk 42 failed." }),
      true,
    );
    assert.equal(
      isDynamicImportChunkError(new TypeError("Cannot read properties of undefined (reading 'map')")),
      false,
    );
    assert.equal(isDynamicImportChunkError(null), false);
  });

  it("throttles repeated chunk auto-reloads within cooldown window", () => {
    const storage = createMemoryStorage();
    let reloadCount = 0;
    const reload = () => {
      reloadCount += 1;
    };

    assert.equal(
      attemptChunkAutoReload("first", { now: 1000, storage, reload }),
      true,
    );
    assert.equal(reloadCount, 1);

    // Within 15s cooldown -> suppressed
    assert.equal(
      attemptChunkAutoReload("second", { now: 5000, storage, reload }),
      false,
    );
    assert.equal(reloadCount, 1);

    // After 15s cooldown -> allowed again
    assert.equal(
      attemptChunkAutoReload("third", { now: 20_000, storage, reload }),
      true,
    );
    assert.equal(reloadCount, 2);
  });
});
