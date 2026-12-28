import { buildCollapseQuestions, compileBrief } from './compiler';
import { getCircuitBreakerSnapshot, tryHybridLlmExtraction } from './llmClient';
import { extractWithRules } from './rulesExtractor';
import { scanRequest } from './scanner';
import type {
  BriefReview,
  CircuitBreakerState,
  EngineMode,
  ProjectPack,
  RawExtractedItem,
} from './types';
import { verifyExtraction } from './verifier';

export interface ReviewOptions {
  title?: string;
  pack?: ProjectPack;
  piiMaskEnabled?: boolean;
  hinglishMode?: boolean;
  preferAi?: boolean;
  /** Optional injected candidates (used for testing / hallucination guard demos). */
  extraCandidates?: RawExtractedItem[];
}

function inferProjectTitle(text: string, pack: ProjectPack): string {
  const cleaned = text.replace(/\[(?:EMAIL|PHONE|UPI)_\d+\]/g, '').trim();
  const forMatch = cleaned.match(
    /(?:website|site|app|store|shop|landing\s+page|portfolio|redesign|branding)\s+for\s+(?:my\s+|our\s+|a\s+)?([a-zA-Z0-9\s&'-]{2,32})/i
  );
  if (forMatch) {
    const subject = forMatch[1].replace(/\b(asap|quickly|urgent|soon|jaldi)\b/gi, '').trim();
    if (subject.length >= 2) {
      const cap = subject.charAt(0).toUpperCase() + subject.slice(1);
      return `${cap} ${pack === 'app' ? 'App' : pack === 'design' ? 'Design' : pack === 'content' ? 'Content' : 'Website'}`;
    }
  }
  const hinglishMatch = cleaned.match(/([a-zA-Z0-9\s]{3,28})\s+ke\s+liye/i);
  if (hinglishMatch) {
    const subject = hinglishMatch[1]
      .replace(/\b(bhai|yaar|sir|ek|thoda|modern|simple|website|bana|do)\b/gi, '')
      .trim();
    if (subject.length >= 2) {
      return `${subject.charAt(0).toUpperCase() + subject.slice(1)} Project`;
    }
  }
  const hindiMatch = cleaned.match(/([\u0900-\u097F\s]{2,28})\s+के\s+लिए/u);
  if (hindiMatch) {
    const subject = hindiMatch[1]
      .replace(/(?:भाई|सर|मेरी|हमारे|एक|थोड़ा|मॉडर्न|सिंपल)/gu, '')
      .trim();
    if (subject.length >= 2) {
      return `${subject} ${pack === 'app' ? 'App' : 'Website'}`;
    }
  }
  const packNames: Record<ProjectPack, string> = {
    website: 'Website Project Brief',
    app: 'App Project Brief',
    design: 'Design Project Brief',
    content: 'Content Project Brief',
  };
  return packNames[pack];
}

/**
 * Synchronous deterministic pipeline (used in offline fallback, live benchmarks, and Vitest).
 */
export function reviewBriefDeterministic(
  rawText: string,
  options: ReviewOptions = {}
): BriefReview {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const pack = options.pack ?? 'website';
  const piiMaskEnabled = options.piiMaskEnabled ?? true;

  // Stage 1: SCAN (in browser, zero AI: PII mask + multi-turn thread parse + contradiction scan + Devanagari/Hinglish)
  const scan = scanRequest(rawText, piiMaskEnabled);
  const hinglishMode = options.hinglishMode ?? (scan.hasHinglish || Boolean(scan.hasDevanagari));

  // Stage 2: EXTRACT (deterministic EN + Hinglish + Devanagari Hindi rules)
  const ruleItems = extractWithRules(scan.maskedText, scan, pack);
  const combinedCandidates = [...ruleItems, ...(options.extraCandidates ?? [])];

  // Stage 3: VERIFY (Receipt Verifier — NO RECEIPT, NO FACT + line/message provenance)
  const { items, auditLog, gate } = verifyExtraction(
    combinedCandidates,
    scan.maskedText,
    pack,
    1,
    scan.thread
  );

  // Stage 4: COMPILE (templates only, zero AI prose)
  const corpusForTitle = scan.thread?.clientCorpusText || scan.maskedText;
  const title = options.title?.trim() || inferProjectTitle(corpusForTitle, pack);
  const brief = compileBrief(title, 1, items, gate);
  const questions = buildCollapseQuestions(items, pack);

  const now = new Date().toISOString();
  const end = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    id: `unfog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    pack,
    version: 1,
    createdAt: now,
    updatedAt: now,
    engineMode: 'rules-only',
    providerLabel: 'Deterministic Rules Engine + Receipt Verifier (Offline-Ready)',
    circuitState: getCircuitBreakerSnapshot().state,
    piiMaskEnabled,
    hinglishMode,
    scan,
    items,
    auditLog,
    gate,
    brief,
    questions,
    replyHistory: [],
    processingMs: Math.max(1, Math.round((end - start) * 10) / 10),
  };
}

/**
 * Full async UnFOG Round 3 pipeline:
 * 1. SCAN in browser (mask PII BEFORE any network call + parse multi-turn threads & contradictions).
 * 2. Attempt rate-limited serverless `/api/extract` with retry + circuit-breaker fallback if preferAi is true.
 * 3. Merge AI suggestions with deterministic EN + Hinglish + Devanagari rules (contradictions stay protected).
 * 4. Run Receipt Verifier (`findExactReceiptSpan()`) over EVERY candidate item with message-level provenance.
 * 5. Compile template brief + prioritised A/B/C Collapse Questions.
 */
export async function reviewBrief(
  rawText: string,
  options: ReviewOptions = {}
): Promise<BriefReview> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const pack = options.pack ?? 'website';
  const piiMaskEnabled = options.piiMaskEnabled ?? true;
  const preferAi = options.preferAi ?? true;

  // Stage 1: SCAN
  const scan = scanRequest(rawText, piiMaskEnabled);
  const hinglishMode = options.hinglishMode ?? (scan.hasHinglish || Boolean(scan.hasDevanagari));

  // Stage 2: EXTRACT
  const ruleItems = extractWithRules(scan.maskedText, scan, pack);
  let candidates: RawExtractedItem[] = [...ruleItems];
  let engineMode: EngineMode = 'rules-only';
  let circuitState: CircuitBreakerState = getCircuitBreakerSnapshot().state;
  let providerLabel = 'Deterministic Rules Engine + Receipt Verifier (Offline-Ready)';

  if (preferAi && typeof window !== 'undefined') {
    const serverResult = await tryHybridLlmExtraction(scan.maskedText, pack, hinglishMode, {
      hasDevanagari: scan.hasDevanagari,
      isMultiTurn: scan.thread?.isMultiTurn,
    });
    circuitState = getCircuitBreakerSnapshot().state;
    if (serverResult) {
      // Keep deterministic contradiction items first so AI suggestions never mask a cross-message conflict
      const contraItems = ruleItems.filter((r) => r.isContradiction);
      const nonContraRules = ruleItems.filter((r) => !r.isContradiction);
      candidates = [...contraItems, ...serverResult.items, ...nonContraRules];
      engineMode = 'hybrid-ai';
      providerLabel = serverResult.providerLabel;
    } else if (circuitState === 'OPEN') {
      providerLabel = 'Deterministic Rules Engine (Circuit-Breaker Fallback Active)';
    }
  }

  if (options.extraCandidates?.length) {
    candidates = [...candidates, ...options.extraCandidates];
  }

  // Stage 3: VERIFY
  const { items, auditLog, gate } = verifyExtraction(
    candidates,
    scan.maskedText,
    pack,
    1,
    scan.thread
  );

  // Stage 4: COMPILE
  const corpusForTitle = scan.thread?.clientCorpusText || scan.maskedText;
  const title = options.title?.trim() || inferProjectTitle(corpusForTitle, pack);
  const brief = compileBrief(title, 1, items, gate);
  const questions = buildCollapseQuestions(items, pack);

  const now = new Date().toISOString();
  const end = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    id: `unfog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    pack,
    version: 1,
    createdAt: now,
    updatedAt: now,
    engineMode,
    providerLabel,
    circuitState,
    piiMaskEnabled,
    hinglishMode,
    scan,
    items,
    auditLog,
    gate,
    brief,
    questions,
    replyHistory: [],
    processingMs: Math.max(1, Math.round((end - start) * 10) / 10),
  };
}

/**
 * Generates realistic hallucinated AI candidate items so users and judges can
 * verify the Receipt Verifier catching and demoting them live!
 */
export function buildHallucinationTestCandidates(): RawExtractedItem[] {
  return [
    {
      id: 'ai-hallucination-1',
      label: 'CONFIRMED',
      category: 'budget',
      slotId: 'budget_revisions',
      title: 'Invented AI Claim: ₹50,000 Fixed Budget',
      summary: 'LLM claimed client agreed to ₹50,000 and 3 revisions.',
      quote: 'our fixed budget is Rs 50,000 with 3 revisions',
      blocking: false,
      source: 'ai',
    },
    {
      id: 'ai-hallucination-2',
      label: 'CONFIRMED',
      category: 'features',
      title: 'Invented AI Claim: Stripe Checkout Included',
      summary: 'LLM assumed online card payments are requested.',
      quote: 'integrate Stripe checkout and subscription billing',
      blocking: false,
      source: 'ai',
    },
  ];
}
