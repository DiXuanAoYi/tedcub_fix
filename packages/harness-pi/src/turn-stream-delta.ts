/**
 * P6-C: streaming delta emitter with persona-init stripping + deferred fallback banner.
 *
 * Extracted from ChatSopEngine.sendMessage. The engine keeps `emitCleanDelta(raw)` as a thin
 * closure and `setFallbackBanner()` replaces the two hand-managed `pendingFallbackBanner` /
 * `fallbackBannerEmitted` flag pairs.
 */
import { PersonaInitStreamFilter } from "@chat-sop/sop-kernel";

export interface TurnStreamDeltaOptions {
  /** True when the persona has not been initialized yet → stream stripper is armed. */
  personaNeedsInit: boolean;
  emitDelta: (text: string) => void;
}

export interface TurnStreamFlushResult {
  remainingText: string;
  extractedRaw: string | null;
}

export class TurnStreamDeltaEmitter {
  private readonly personaFilter: PersonaInitStreamFilter | null;
  private pendingFallbackBanner = "";
  private fallbackBannerEmitted = false;

  constructor(private readonly opts: TurnStreamDeltaOptions) {
    this.personaFilter = opts.personaNeedsInit ? new PersonaInitStreamFilter() : null;
  }

  get hasPersonaFilter(): boolean {
    return this.personaFilter !== null;
  }

  /** Arm a banner that is emitted (and stripped through the filter) right before the next delta. */
  setFallbackBanner(banner: string): void {
    this.pendingFallbackBanner = banner;
    this.fallbackBannerEmitted = false;
  }

  push(rawDelta: string): void {
    if (!rawDelta) return;
    if (this.pendingFallbackBanner && !this.fallbackBannerEmitted) {
      this.fallbackBannerEmitted = true;
      const banner = this.pendingFallbackBanner;
      this.pendingFallbackBanner = "";
      if (this.personaFilter) {
        const cleanBanner = this.personaFilter.push(banner);
        if (cleanBanner) this.opts.emitDelta(cleanBanner);
      } else {
        this.opts.emitDelta(banner);
      }
    }
    if (this.personaFilter) {
      const clean = this.personaFilter.push(rawDelta);
      if (clean) this.opts.emitDelta(clean);
    } else {
      this.opts.emitDelta(rawDelta);
    }
  }

  flush(opts?: { emitRemaining?: boolean }): TurnStreamFlushResult {
    if (!this.personaFilter) return { remainingText: "", extractedRaw: null };
    const flushed = this.personaFilter.flush();
    if (flushed.remainingText && opts?.emitRemaining !== false) {
      this.opts.emitDelta(flushed.remainingText);
    }
    return { remainingText: flushed.remainingText, extractedRaw: flushed.extractedRaw };
  }
}
