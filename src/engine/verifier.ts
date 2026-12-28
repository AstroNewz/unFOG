import { getDecisionChecklist, VAGUE_LEXICON } from './lexicon';
import { parseChatThread, resolveSpanProvenance } from './threadParser';
import type {
  AuditEntry,
  GoHoldGate,
  ParsedChatThread,
  ProjectPack,
  RawExtractedItem,
  ReceiptProvenance,
  TextSpan,
  VerifiedReviewItem,
} from './types';

interface NormalizedMap {
  normalized: string;
  /** Maps each character index in `normalized` back to its index in `raw`. */
  indexMap: number[];
}

/**
 * Normalizes whitespace and case while preserving an exact character map back
 * to the original request string (including Unicode Devanagari characters and matras)
 * so verified receipts highlight accurately.
 */
export function buildNormalizedMap(raw: string): NormalizedMap {
  let normalized = '';
  const indexMap: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (normalized.length > 0 && !inWhitespace) {
        normalized += ' ';
        indexMap.push(i);
        inWhitespace = true;
      }
    } else {
      const lowered = ch.toLowerCase();
      for (let k = 0; k < lowered.length; k += 1) {
        normalized += lowered[k];
        indexMap.push(i);
      }
      inWhitespace = false;
    }
  }

  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    indexMap.pop();
  }

  return { normalized, indexMap };
}

function normalizeQuoteString(quote: string): string {
  return quote
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Deterministic Receipt Lookup:
 * Checks whether `quote` genuinely exists in `sourceText` after case and
 * whitespace normalization. Honest quotes pass; invented/paraphrased quotes fail.
 */
export function findExactReceiptSpan(
  quote: string | null | undefined,
  sourceText: string
): TextSpan | null {
  if (!quote || !sourceText) return null;
  const cleanQuote = normalizeQuoteString(quote);
  if (cleanQuote.length < 2) return null;

  const { normalized, indexMap } = buildNormalizedMap(sourceText);
  const idx = normalized.indexOf(cleanQuote);
  if (idx === -1) return null;

  const start = indexMap[idx];
  const lastNormIdx = idx + cleanQuote.length - 1;
  const end = (indexMap[lastNormIdx] ?? start) + 1;
  return { start, end };
}

/**
 * Checks if a short confirmed quote is actually just a vague/foggy phrase
 * from the English + Hinglish + Devanagari Hindi lexicon without concrete specifics.
 */
export function detectVagueOnlyQuote(quote: string): string | null {
  const trimmed = quote.trim();
  const hasConcreteAnchor =
    /(?:\b\d{1,2}\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b\d{4}-\d{2}-\d{2}\b|(?:₹|rs\.?|\$|€|£)\s*[0-9०-९]+|\b\d+\s*(?:k|lakh|pages?|screens?|revisions?|days?|weeks?)\b|[0-9०-९]+\s*(?:पेज|स्क्रीन|रिवीजन|दिन|हजार|लाख|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|फरवरी|जनवरी|अक्टूबर|नवंबर|दिसंबर))/iu.test(
      trimmed
    );
  if (hasConcreteAnchor) return null;

  for (const entry of VAGUE_LEXICON) {
    entry.pattern.lastIndex = 0;
    const match = entry.pattern.exec(trimmed);
    if (match) {
      const ratio = match[0].length / Math.max(trimmed.length, 1);
      if (ratio >= 0.45 || trimmed.split(/\s+/).length <= 3) {
        return entry.term;
      }
    }
  }
  return null;
}

export interface VerificationOutput {
  items: VerifiedReviewItem[];
  auditLog: AuditEntry[];
  gate: GoHoldGate;
}

export function computeGoHoldGate(items: VerifiedReviewItem[]): GoHoldGate {
  const confirmedCount = items.filter((i) => i.label === 'CONFIRMED').length;
  const unclearCount = items.filter((i) => i.label === 'UNCLEAR').length;
  const missingCount = items.filter((i) => i.label === 'MISSING').length;
  const blockingCount = items.filter(
    (i) => (i.label === 'MISSING' || i.label === 'UNCLEAR') && i.blocking
  ).length;
  const contradictionCount = items.filter((i) => i.isContradiction && i.label === 'UNCLEAR').length;

  const totalChecklistWeight = Math.max(confirmedCount + unclearCount + missingCount, 1);
  const rawScore = Math.round(((confirmedCount + unclearCount * 0.25) / totalChecklistWeight) * 100);
  const readinessScore = blockingCount === 0 ? Math.max(rawScore, 85) : Math.min(rawScore, 75);

  if (blockingCount === 0) {
    return {
      status: 'GO',
      blockingCount: 0,
      confirmedCount,
      unclearCount,
      missingCount,
      readinessScore,
      reason:
        unclearCount > 0 || missingCount > 0
          ? `Safe to start: all blocking decisions have verified receipts (${unclearCount + missingCount} non-blocking detail${unclearCount + missingCount === 1 ? '' : 's'} can be confirmed during review).`
          : 'Safe to start today: every required decision is backed by a verified client receipt.',
    };
  }

  return {
    status: 'HOLD',
    blockingCount,
    confirmedCount,
    unclearCount,
    missingCount,
    readinessScore,
    reason:
      contradictionCount > 0
        ? `Hold before quoting or building: ${blockingCount} blocking decision${blockingCount === 1 ? '' : 's'} remain open (including ${contradictionCount} cross-message contradiction${contradictionCount === 1 ? '' : 's'}).`
        : `Hold before quoting or building: ${blockingCount} blocking decision${blockingCount === 1 ? '' : 's'} still lack a clear client receipt.`,
  };
}

/**
 * Stage 3: THE RECEIPT VERIFIER (Deterministic Code — NO RECEIPT, NO FACT)
 * Verifies verbatim receipts via `findExactReceiptSpan()`, attaches message-level
 * line provenance, validates competing contradiction quotes, and reconciles
 * unmentioned gaps against the fixed Decision Checklist.
 */
export function verifyExtraction(
  candidates: RawExtractedItem[],
  sourceText: string,
  pack: ProjectPack = 'website',
  originVersion = 1,
  preParsedThread?: ParsedChatThread
): VerificationOutput {
  const verifiedItems: VerifiedReviewItem[] = [];
  const auditLog: AuditEntry[] = [];
  const seenKeys = new Set<string>();
  const thread = preParsedThread ?? parseChatThread(sourceText);

  // Identify slots/categories flagged as cross-message contradictions so LLM CONFIRMED claims cannot bypass them
  const contradictedSlotIds = new Set(
    candidates
      .filter((c) => c.isContradiction && c.slotId)
      .map((c) => c.slotId as string)
  );

  candidates.forEach((raw, index) => {
    const itemId = raw.id || `item-${originVersion}-${index + 1}`;
    const candidateLabel = raw.label;
    let finalLabel = raw.label;
    let span: TextSpan | null = null;
    let provenance: ReceiptProvenance | null = null;
    let competingQuote: string | null = raw.competingQuote?.trim() || null;
    let competingSpan: TextSpan | null = null;
    let competingProvenance: ReceiptProvenance | null = null;
    let verified = false;
    let demoted = false;
    let demotionReason: string | undefined;
    let quote: string | null = raw.quote?.trim() || null;
    let vagueTerm: string | null = raw.vagueTerm ?? null;
    let blocking = raw.blocking;

    if (candidateLabel === 'CONFIRMED' || candidateLabel === 'UNCLEAR') {
      span = findExactReceiptSpan(quote, sourceText);

      if (!span) {
        // CORE INVARIANT: NO RECEIPT, NO FACT
        finalLabel = 'MISSING';
        verified = false;
        demoted = true;
        demotionReason =
          'No receipt found in source request — demoted to MISSING by Receipt Verifier.';
        blocking = true;
        quote = null;
        competingQuote = null;
      } else {
        quote = sourceText.slice(span.start, span.end);
        provenance = resolveSpanProvenance(span, sourceText, thread);
        verified = true;

        // Verify optional competing quote (for cross-message contradictions)
        if (competingQuote) {
          competingSpan = findExactReceiptSpan(competingQuote, sourceText);
          if (competingSpan) {
            competingQuote = sourceText.slice(competingSpan.start, competingSpan.end);
            competingProvenance = resolveSpanProvenance(competingSpan, sourceText, thread);
          } else {
            competingQuote = null;
          }
        }

        if (candidateLabel === 'CONFIRMED') {
          const detectedVague = detectVagueOnlyQuote(quote);
          if (detectedVague) {
            finalLabel = 'UNCLEAR';
            vagueTerm = detectedVague;
            demoted = true;
            demotionReason = `Quote contains foggy phrasing ("${detectedVague}") — demoted from CONFIRMED to UNCLEAR.`;
            const lexMatch = VAGUE_LEXICON.find((v) => v.term === detectedVague);
            blocking = lexMatch?.blocking ?? raw.blocking;
          } else if (raw.slotId && contradictedSlotIds.has(raw.slotId)) {
            finalLabel = 'UNCLEAR';
            demoted = true;
            blocking = true;
            demotionReason = `Slot "${raw.slotId}" has conflicting client statements across the thread — demoted from CONFIRMED to UNCLEAR.`;
          }
        }
      }
    } else {
      verified = true;
      quote = null;
      competingQuote = null;
    }

    const dedupeKey = `${finalLabel}:${raw.category}:${Boolean(raw.isContradiction)}:${(quote || raw.slotId || raw.title).toLowerCase()}`;
    auditLog.push({
      id: `audit-${itemId}`,
      itemId,
      title: raw.title,
      candidateLabel,
      finalLabel,
      quote,
      source: raw.source,
      verified,
      demoted,
      reason: demoted
        ? demotionReason!
        : finalLabel === 'MISSING'
          ? 'Marked MISSING (no claim made).'
          : `Verified verbatim receipt at chars ${span!.start}–${span!.end}${provenance ? ` [${provenance.label}]` : ''}.`,
      span,
      provenanceLabel: provenance?.label,
    });

    if (seenKeys.has(dedupeKey)) {
      return;
    }
    seenKeys.add(dedupeKey);

    verifiedItems.push({
      id: itemId,
      label: finalLabel,
      category: raw.category,
      slotId: raw.slotId,
      title: raw.title,
      summary:
        demoted && finalLabel === 'MISSING'
          ? `${raw.summary} [Demoted: quote not found in original request — To be confirmed]`
          : raw.summary,
      quote,
      receiptSpan: span,
      provenance,
      competingQuote,
      competingSpan,
      competingProvenance,
      isContradiction: Boolean(raw.isContradiction && competingQuote),
      vagueTerm,
      blocking,
      source: raw.source,
      verified,
      demoted,
      demotionReason,
      originVersion,
    });
  });

  // Reconcile against Fixed Decision Checklist
  const checklist = getDecisionChecklist(pack);
  const confirmedSlots = new Set(
    verifiedItems
      .filter((i) => i.label === 'CONFIRMED' && i.slotId)
      .map((i) => i.slotId as string)
  );
  const confirmedCategories = new Set(
    verifiedItems.filter((i) => i.label === 'CONFIRMED').map((i) => i.category)
  );
  const existingMissingOrContradictedSlots = new Set(
    verifiedItems
      .filter(
        (i) =>
          (i.label === 'MISSING' || (i.label === 'UNCLEAR' && i.isContradiction)) && i.slotId
      )
      .map((i) => i.slotId as string)
  );

  for (const slot of checklist) {
    const isCoveredBySlot = confirmedSlots.has(slot.slotId);
    const isCoveredByCategory =
      slot.slotId !== 'content_supply' &&
      slot.slotId !== 'pages_scope' &&
      !contradictedSlotIds.has(slot.slotId) &&
      confirmedCategories.has(slot.category);

    if (
      !isCoveredBySlot &&
      !isCoveredByCategory &&
      !existingMissingOrContradictedSlots.has(slot.slotId)
    ) {
      const missingId = `slot-${slot.slotId}`;
      verifiedItems.push({
        id: missingId,
        label: 'MISSING',
        category: slot.category,
        slotId: slot.slotId,
        title: slot.title,
        summary: slot.missingSummary,
        quote: null,
        receiptSpan: null,
        provenance: null,
        vagueTerm: null,
        blocking: slot.blocking,
        source: 'rule',
        verified: true,
        demoted: false,
        originVersion,
      });

      auditLog.push({
        id: `audit-${missingId}`,
        itemId: missingId,
        title: slot.title,
        candidateLabel: 'MISSING',
        finalLabel: 'MISSING',
        quote: null,
        source: 'rule',
        verified: true,
        demoted: false,
        reason: `Fixed Decision Checklist slot "${slot.slotId}" has no verified receipt — marked MISSING.`,
        span: null,
      });
    }
  }

  const gate = computeGoHoldGate(verifiedItems);

  return {
    items: verifiedItems,
    auditLog,
    gate,
  };
}
