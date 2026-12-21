import { VIEWER_ERROR_CODES, type ViewerErrorCode, type WithOpenId } from './types';

/**
 * Tracks the active openId for a DocumentView instance so stale events from a
 * previous open (or after unmount) are dropped before reaching host callbacks.
 * Implements SDD section 8.2 rule 1 and rule 6.
 */
export class OpenEventGate {
  private activeOpenId: number | null = null;
  private minOpenId: number;
  private unmounted = false;

  constructor(initialMinOpenId = 0) {
    this.minOpenId = initialMinOpenId;
  }

  /** Accept events belonging to a new openId, ignoring any smaller id. */
  acceptFrom(openId: number): void {
    if (this.unmounted) {
      return;
    }
    if (this.activeOpenId === null || openId > this.activeOpenId) {
      this.activeOpenId = openId;
    }
  }

  /** Reset when source changes before the next native event arrives. */
  markSourceChanged(): void {
    // Prevent stale events already queued on the bridge from a prior open from
    // passing through while activeOpenId is null awaiting the new open's events.
    this.minOpenId = Math.max(this.minOpenId + 1, (this.activeOpenId ?? 0) + 1);
    this.activeOpenId = null;
  }

  /** Permanently suppress all further events on unmount. */
  unmount(): void {
    this.unmounted = true;
    this.activeOpenId = null;
  }

  /**
   * Returns true if an event with the given openId should be forwarded to JS.
   * When an event carries a higher openId than currently seen (because native
   * bumped openId on source change), it advances activeOpenId.
   */
  shouldEmit(eventOpenId?: number): boolean {
    if (this.unmounted) {
      return false;
    }
    if (typeof eventOpenId !== 'number') {
      return true;
    }
    if (eventOpenId < this.minOpenId) {
      return false;
    }
    if (this.activeOpenId === null) {
      this.activeOpenId = eventOpenId;
      return true;
    }
    if (eventOpenId < this.activeOpenId) {
      return false;
    }
    if (eventOpenId > this.activeOpenId) {
      this.activeOpenId = eventOpenId;
    }
    return true;
  }

  get currentOpenId(): number | null {
    return this.activeOpenId;
  }
}

export function stripOpenId<T extends object>(event: WithOpenId<T>): T {
  const { openId: _openId, ...rest } = event;
  return rest as T;
}

export function normalizeErrorCode(raw: unknown): ViewerErrorCode {
  if (typeof raw === 'string' && (VIEWER_ERROR_CODES as readonly string[]).includes(raw)) {
    return raw as ViewerErrorCode;
  }
  return 'INTERNAL';
}
