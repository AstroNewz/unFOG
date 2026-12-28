import {
  ExtractionResponseSchema,
  type CircuitBreakerState,
  type ProjectPack,
  type RawExtractedItem,
} from './types';

export interface CircuitBreakerSnapshot {
  state: CircuitBreakerState;
  consecutiveFailures: number;
  openedAt: number | null;
  cooldownMs: number;
  lastError: string | null;
}

export interface HybridClientOptions {
  hasDevanagari?: boolean;
  isMultiTurn?: boolean;
  maxRetries?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  failureThreshold?: number;
  cooldownMs?: number;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
}

let breakerState: CircuitBreakerState = 'CLOSED';
let consecutiveFailures = 0;
let openedAt: number | null = null;
let activeCooldownMs = 45_000;
let lastError: string | null = null;

export function getCircuitBreakerSnapshot(now = Date.now()): CircuitBreakerSnapshot {
  if (breakerState === 'OPEN' && openedAt !== null && now - openedAt >= activeCooldownMs) {
    return {
      state: 'HALF_OPEN',
      consecutiveFailures,
      openedAt,
      cooldownMs: activeCooldownMs,
      lastError,
    };
  }
  return {
    state: breakerState,
    consecutiveFailures,
    openedAt,
    cooldownMs: activeCooldownMs,
    lastError,
  };
}

export function resetCircuitBreaker(): void {
  breakerState = 'CLOSED';
  consecutiveFailures = 0;
  openedAt = null;
  activeCooldownMs = 45_000;
  lastError = null;
}

function recordSuccess(): void {
  breakerState = 'CLOSED';
  consecutiveFailures = 0;
  openedAt = null;
  lastError = null;
}

function recordFailure(reason: string, threshold: number, cooldownMs: number, now: number): void {
  consecutiveFailures += 1;
  lastError = reason;
  activeCooldownMs = cooldownMs;
  if (breakerState === 'HALF_OPEN' || consecutiveFailures >= threshold) {
    breakerState = 'OPEN';
    openedAt = now;
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Production Hybrid LLM Extraction Client with Retry + Circuit-Breaker Fallback.
 * - Retries transient network / 429 / 502 / 504 errors with exponential backoff.
 * - Fast-trips on 503 (`no LLM_API_KEY configured`) so offline/rules-only deployments incur zero retry lag.
 * - Trips into OPEN after `failureThreshold` failures and probes via HALF_OPEN after `cooldownMs`.
 * - Every returned AI item STILL passes through `verifyExtraction()` (`findExactReceiptSpan()`).
 */
export async function tryHybridLlmExtraction(
  maskedText: string,
  pack: ProjectPack,
  hinglishMode: boolean,
  opts: HybridClientOptions = {}
): Promise<{
  items: RawExtractedItem[];
  providerLabel: string;
  circuitState: CircuitBreakerState;
  attempts: number;
} | null> {
  const nowFn = opts.nowFn ?? Date.now;
  const fetchFn = opts.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchFn) return null;

  const threshold = opts.failureThreshold ?? 2;
  const cooldownMs = opts.cooldownMs ?? 45_000;
  const maxRetries = opts.maxRetries ?? 1;
  const baseDelayMs = opts.retryDelayMs ?? 260;
  const timeoutMs = opts.timeoutMs ?? 8_500;

  const currentNow = nowFn();
  if (breakerState === 'OPEN' && openedAt !== null) {
    if (currentNow - openedAt < activeCooldownMs) {
      // Circuit is OPEN: immediately fall back to deterministic Rules Engine
      return null;
    }
    // Cooldown elapsed: allow a single HALF_OPEN probe
    breakerState = 'HALF_OPEN';
  }

  const maxAttempts = breakerState === 'HALF_OPEN' ? 1 : maxRetries + 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchFn('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: maskedText,
          pack,
          hinglishMode,
          hasDevanagari: Boolean(opts.hasDevanagari),
          isMultiTurn: Boolean(opts.isMultiTurn),
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      // 503 means server intentionally has no LLM_API_KEY configured -> open circuit cleanly without retrying
      if (res.status === 503) {
        breakerState = 'OPEN';
        openedAt = nowFn();
        activeCooldownMs = cooldownMs;
        lastError = 'Server running in deterministic rules-only mode (503).';
        return null;
      }

      // 400 validation error is non-retryable
      if (res.status === 400) {
        recordFailure('Bad payload (400)', threshold, cooldownMs, nowFn());
        return null;
      }

      if (!res.ok) {
        const isTransient = res.status === 429 || res.status >= 500;
        if (isTransient && attempt < maxAttempts) {
          await sleep(baseDelayMs * attempt);
          continue;
        }
        recordFailure(`HTTP ${res.status}`, threshold, cooldownMs, nowFn());
        return null;
      }

      const json = await res.json();
      const parsed = ExtractionResponseSchema.safeParse(json);
      if (!parsed.success || parsed.data.items.length === 0) {
        recordFailure('Invalid or empty schema from /api/extract', threshold, cooldownMs, nowFn());
        return null;
      }

      recordSuccess();
      return {
        items: parsed.data.items.map((item) => ({ ...item, source: 'ai' as const })),
        providerLabel: parsed.data.model
          ? `Hybrid AI (${parsed.data.provider ?? 'LLM'}: ${parsed.data.model}) + Receipt Verifier`
          : 'Hybrid AI + Receipt Verifier',
        circuitState: breakerState,
        attempts: attempt,
      };
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : 'Network error';
      if (attempt < maxAttempts) {
        await sleep(baseDelayMs * attempt);
        continue;
      }
      recordFailure(msg, threshold, cooldownMs, nowFn());
      return null;
    }
  }

  return null;
}
