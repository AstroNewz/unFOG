import {
  ExtractionResponseSchema,
  type CircuitBreakerState,
  type ProjectPack,
  type RawExtractedItem,
} from './types';

export type UserAiProvider = 'gemini' | 'groq' | 'openai' | 'openrouter';

export interface SessionAiConfig {
  provider: UserAiProvider;
  apiKey: string;
  model?: string;
}

const SESSION_AI_KEY = 'unfog_session_ai_cfg_v1';

export function loadSessionAiConfig(): SessionAiConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_AI_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionAiConfig>;
    if (!parsed.apiKey || typeof parsed.apiKey !== 'string') return null;
    const provider: UserAiProvider =
      parsed.provider === 'groq' ||
      parsed.provider === 'openai' ||
      parsed.provider === 'openrouter'
        ? parsed.provider
        : 'gemini';
    return {
      provider,
      apiKey: parsed.apiKey.trim(),
      model: parsed.model?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

export function saveSessionAiConfig(cfg: SessionAiConfig | null): void {
  if (typeof window === 'undefined') return;
  if (!cfg || !cfg.apiKey.trim()) {
    window.sessionStorage.removeItem(SESSION_AI_KEY);
  } else {
    window.sessionStorage.setItem(
      SESSION_AI_KEY,
      JSON.stringify({
        provider: cfg.provider,
        apiKey: cfg.apiKey.trim(),
        model: cfg.model?.trim() || undefined,
      })
    );
  }
  // Reset any cached no-key bypass or tripped circuit whenever credentials change
  resetCircuitBreaker();
}

export interface CircuitBreakerSnapshot {
  state: CircuitBreakerState;
  consecutiveFailures: number;
  openedAt: number | null;
  cooldownMs: number;
  lastError: string | null;
  serverKeylessMode: boolean;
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
  sessionAi?: SessionAiConfig | null;
}

let breakerState: CircuitBreakerState = 'CLOSED';
let consecutiveFailures = 0;
let openedAt: number | null = null;
let activeCooldownMs = 45_000;
let lastError: string | null = null;
let serverNoKeyUntil: number | null = null;

export function getCircuitBreakerSnapshot(now = Date.now()): CircuitBreakerSnapshot {
  const keylessActive = serverNoKeyUntil !== null && now < serverNoKeyUntil;
  if (breakerState === 'OPEN' && openedAt !== null && now - openedAt >= activeCooldownMs) {
    return {
      state: 'HALF_OPEN',
      consecutiveFailures,
      openedAt,
      cooldownMs: activeCooldownMs,
      lastError,
      serverKeylessMode: keylessActive,
    };
  }
  return {
    state: breakerState,
    consecutiveFailures,
    openedAt,
    cooldownMs: activeCooldownMs,
    lastError,
    serverKeylessMode: keylessActive,
  };
}

export function resetCircuitBreaker(): void {
  breakerState = 'CLOSED';
  consecutiveFailures = 0;
  openedAt = null;
  activeCooldownMs = 45_000;
  lastError = null;
  serverNoKeyUntil = null;
}

function recordSuccess(): void {
  breakerState = 'CLOSED';
  consecutiveFailures = 0;
  openedAt = null;
  lastError = null;
  serverNoKeyUntil = null;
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
 * - Fast-caches 503 (`no server LLM_API_KEY configured`) cleanly without marking the circuit broken,
 *   while honoring any user-configured session API key immediately.
 * - Trips into OPEN after `failureThreshold` upstream errors and probes via HALF_OPEN after `cooldownMs`.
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
  const sessionCfg = opts.sessionAi !== undefined ? opts.sessionAi : loadSessionAiConfig();

  const currentNow = nowFn();

  // If server previously reported no server key (503) and user hasn't supplied a session key, skip redundant fetch
  if (!sessionCfg && serverNoKeyUntil !== null && currentNow < serverNoKeyUntil) {
    return null;
  }

  if (breakerState === 'OPEN' && openedAt !== null) {
    if (currentNow - openedAt < activeCooldownMs) {
      return null;
    }
    breakerState = 'HALF_OPEN';
  }

  const maxAttempts = breakerState === 'HALF_OPEN' ? 1 : maxRetries + 1;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (sessionCfg?.apiKey) {
    headers['x-unfog-api-key'] = sessionCfg.apiKey;
    headers['x-unfog-provider'] = sessionCfg.provider;
    if (sessionCfg.model) {
      headers['x-unfog-model'] = sessionCfg.model;
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchFn('/api/extract', {
        method: 'POST',
        headers,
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

      // 503 means server intentionally has no LLM_API_KEY configured -> fast offline mode without fault state
      if (res.status === 503) {
        serverNoKeyUntil = nowFn() + 120_000;
        return null;
      }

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
