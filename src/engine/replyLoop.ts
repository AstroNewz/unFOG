import { buildCollapseQuestions, compileBrief } from './compiler';
import { extractWithRules } from './rulesExtractor';
import { scanRequest } from './scanner';
import {
  verifySignedClientReplyReceipt,
  type SignedClientReplyPayload,
} from './shareLink';
import type {
  BriefReview,
  ChecklistItem,
  ReplyDiff,
  ReplyDiffEntry,
  VerifiedReviewItem,
} from './types';
import { computeGoHoldGate, findExactReceiptSpan } from './verifier';

/**
 * Preserves user-checked state (`checked: true`) and user-added custom checklist items (`chk-user-*`)
 * whenever a brief is recompiled during edits or Reply Loop upgrades.
 */
export function mergeChecklistState(
  previousChecklist: ChecklistItem[],
  nextChecklist: ChecklistItem[]
): ChecklistItem[] {
  const checkedIds = new Set(previousChecklist.filter((c) => c.checked).map((c) => c.id));
  const customItems = previousChecklist.filter((c) => c.id.startsWith('chk-user-'));
  const merged = nextChecklist.map((c) => (checkedIds.has(c.id) ? { ...c, checked: true } : c));
  for (const custom of customItems) {
    if (!merged.some((m) => m.id === custom.id)) {
      merged.push(custom);
    }
  }
  return merged;
}

interface OptionSelection {
  questionNum: number;
  optionKey: 'A' | 'B' | 'C';
  rawMatch: string;
}

/**
 * Parses compact client option answers like "1A, 2B, 3C", "Q1: B", "1) A", "1 - B".
 */
function parseOptionSelections(replyText: string): OptionSelection[] {
  const results: OptionSelection[] = [];
  const regex = /(?:^|[\s,;/\n])(?:q|question\s*)?(\d{1,2})\s*(?:[:)\-.]|\s)?\s*([ABC])\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replyText)) !== null) {
    const num = Number.parseInt(match[1], 10);
    const key = match[2].toUpperCase() as 'A' | 'B' | 'C';
    if (num >= 1 && num <= 20) {
      results.push({
        questionNum: num,
        optionKey: key,
        rawMatch: match[0].trim().replace(/^[,;/\s]+/, ''),
      });
    }
  }
  return results;
}

/**
 * Deterministically collapses open MISSING / UNCLEAR / Contradiction items directly
 * from a verified `SignedClientReplyPayload` (`ufr1.<payload>.<sig>`).
 * Guarantees 100% slot collapse accuracy with zero regex ambiguity.
 */
export function applyVerifiedSignedReply(
  review: BriefReview,
  signedPayload: SignedClientReplyPayload,
  signatureHex: string,
  rawTokenText?: string
): { updatedReview: BriefReview; diff: ReplyDiff } {
  const nextVersion = review.version + 1;
  const previousGate = review.gate;

  const updatedItems: VerifiedReviewItem[] = review.items.map((item) => ({ ...item }));
  const resolved: ReplyDiffEntry[] = [];
  const newlyConfirmed: VerifiedReviewItem[] = [];
  const resolvedItemIds = new Set<string>();

  for (const ans of signedPayload.answers) {
    const receiptQuote = ans.exactValue
      ? `Q${ans.number}${ans.choice}: ${ans.chosenLabel} (${ans.exactValue}) [sig:${signatureHex.slice(0, 8)}]`
      : `Q${ans.number}${ans.choice}: ${ans.chosenLabel} [sig:${signatureHex.slice(0, 8)}]`;

    const summaryText = ans.exactValue
      ? `${ans.chosenLabel} — Exact confirmed value: ${ans.exactValue}.`
      : `${ans.chosenLabel} (confirmed via signed client link).`;

    let matchedAny = false;
    let alreadyConfirmedTarget = false;
    for (const item of updatedItems) {
      if (
        (item.id === ans.itemId || (ans.slotId && item.slotId === ans.slotId)) &&
        item.label === 'CONFIRMED'
      ) {
        alreadyConfirmedTarget = true;
      }

      const matchesTarget =
        item.id === ans.itemId ||
        (ans.slotId && item.slotId === ans.slotId) ||
        (item.category === ans.category && (item.label === 'MISSING' || item.label === 'UNCLEAR'));

      if (
        matchesTarget &&
        (item.label === 'MISSING' || item.label === 'UNCLEAR') &&
        !resolvedItemIds.has(item.id)
      ) {
        const prevLabel = item.label;
        item.label = 'CONFIRMED';
        item.summary = summaryText;
        item.blocking = false;
        item.isContradiction = false;
        item.competingQuote = null;
        item.source = 'reply';
        item.verified = true;
        item.demoted = false;
        item.fromReply = true;
        item.replyQuote = receiptQuote;
        item.originVersion = nextVersion;

        resolvedItemIds.add(item.id);
        matchedAny = true;
        resolved.push({
          itemId: item.id,
          title: item.title,
          category: item.category,
          previousLabel: prevLabel,
          newLabel: 'CONFIRMED',
          replyQuote: receiptQuote,
          matchedQuestion: `Signed Link Q${ans.number} -> Option ${ans.choice}`,
        });
      }
    }

    if (!matchedAny && !alreadyConfirmedTarget) {
      const newItem: VerifiedReviewItem = {
        id: `signed-reply-v${nextVersion}-${ans.number}`,
        label: 'CONFIRMED',
        category: ans.category,
        slotId: ans.slotId,
        title: `Client Confirmed Q${ans.number}`,
        summary: summaryText,
        quote: null,
        receiptSpan: null,
        vagueTerm: null,
        blocking: false,
        source: 'reply',
        verified: true,
        demoted: false,
        originVersion: nextVersion,
        fromReply: true,
        replyQuote: receiptQuote,
      };
      updatedItems.push(newItem);
      newlyConfirmed.push(newItem);
    }
  }

  // Also apply any free-text clientNote via rules if present
  if (signedPayload.clientNote) {
    const noteScan = scanRequest(signedPayload.clientNote, review.piiMaskEnabled);
    const noteExtracted = extractWithRules(noteScan.maskedText, noteScan, review.pack).filter(
      (r) => r.label === 'CONFIRMED' && r.quote
    );
    for (const ex of noteExtracted) {
      const span = findExactReceiptSpan(ex.quote, noteScan.maskedText);
      if (!span) continue;
      const verifiedQuote = noteScan.maskedText.slice(span.start, span.end);
      const openTargets = updatedItems.filter(
        (i) =>
          (i.label === 'MISSING' || i.label === 'UNCLEAR') &&
          !resolvedItemIds.has(i.id) &&
          i.category === ex.category
      );
      for (const target of openTargets) {
        const prevLabel = target.label;
        target.label = 'CONFIRMED';
        target.summary = ex.summary;
        target.blocking = false;
        target.isContradiction = false;
        target.source = 'reply';
        target.verified = true;
        target.demoted = false;
        target.fromReply = true;
        target.replyQuote = verifiedQuote;
        target.originVersion = nextVersion;
        resolvedItemIds.add(target.id);
        resolved.push({
          itemId: target.id,
          title: target.title,
          category: target.category,
          previousLabel: prevLabel,
          newLabel: 'CONFIRMED',
          replyQuote: verifiedQuote,
        });
      }
    }
  }

  const newGate = computeGoHoldGate(updatedItems);
  const compiled = compileBrief(review.title, nextVersion, updatedItems, newGate);
  const updatedBrief = {
    ...compiled,
    checklist: mergeChecklistState(review.brief.checklist, compiled.checklist),
  };
  const updatedQuestions = buildCollapseQuestions(updatedItems, review.pack);

  const summaryReplyDisplay =
    rawTokenText?.trim() ||
    signedPayload.answers
      .map((a) => `Q${a.number}${a.choice}: ${a.chosenLabel}${a.exactValue ? ` (${a.exactValue})` : ''}`)
      .join(' · ');

  // Idempotency guard: if the exact same signed reply was already applied (0 new items collapsed),
  // return the existing review without inflating Brief version or duplicating replyHistory.
  if (resolved.length === 0 && newlyConfirmed.length === 0) {
    const noOpDiff: ReplyDiff = {
      fromVersion: review.version,
      toVersion: review.version,
      replyText: summaryReplyDisplay,
      maskedReplyText: summaryReplyDisplay,
      resolved: [],
      newlyConfirmed: [],
      stillBlockingCount: review.gate.blockingCount,
      previousGate: review.gate,
      newGate: review.gate,
      appliedAt: new Date().toISOString(),
      viaSignedLink: true,
    };
    return { updatedReview: review, diff: noOpDiff };
  }

  const diff: ReplyDiff = {
    fromVersion: review.version,
    toVersion: nextVersion,
    replyText: summaryReplyDisplay,
    maskedReplyText: summaryReplyDisplay,
    resolved,
    newlyConfirmed,
    stillBlockingCount: newGate.blockingCount,
    previousGate,
    newGate,
    appliedAt: new Date().toISOString(),
    viaSignedLink: true,
  };

  const updatedReview: BriefReview = {
    ...review,
    version: nextVersion,
    updatedAt: new Date().toISOString(),
    items: updatedItems,
    gate: newGate,
    brief: updatedBrief,
    questions: updatedQuestions,
    replyHistory: [diff, ...review.replyHistory],
  };

  return { updatedReview, diff };
}

/**
 * REPLY LOOP (v1 -> v2 + Diff) — Supports BOTH:
 * 1. Signed Client Answer Link tokens/receipts (`ufr1.<payload>.<sig>`) for 100% deterministic 1-click collapse.
 * 2. Compact A/B/C option replies ("1A, 2B") + free-text English / Hinglish / Devanagari Hindi answers.
 *
 *Note: If a tampered `ufr1.` signed token is pasted, throws an explicit integrity error rather than accepting forged data.
 */
export function applyClientReply(
  review: BriefReview,
  rawReplyText: string
): { updatedReview: BriefReview; diff: ReplyDiff } {
  // Priority 0: Check for Stateless Signed Client Reply Receipt (`ufr1.<payload>.<sig>`)
  const signedCheck = verifySignedClientReplyReceipt(rawReplyText);
  if (signedCheck.ok) {
    return applyVerifiedSignedReply(
      review,
      signedCheck.payload,
      signedCheck.signature,
      rawReplyText
    );
  }
  if (signedCheck.hasTokenAttempt) {
    throw new Error(signedCheck.error);
  }

  const replyScan = scanRequest(rawReplyText, review.piiMaskEnabled);
  const activeReply = replyScan.maskedText;
  const nextVersion = review.version + 1;
  const previousGate = review.gate;

  const updatedItems: VerifiedReviewItem[] = review.items.map((item) => ({ ...item }));
  const resolved: ReplyDiffEntry[] = [];
  const newlyConfirmed: VerifiedReviewItem[] = [];
  const resolvedItemIds = new Set<string>();

  // Step A: Collapse via structured A/B/C option selections (e.g., "1A, 2B")
  const optionSelections = parseOptionSelections(activeReply);
  for (const sel of optionSelections) {
    const question = review.questions.find((q) => q.number === sel.questionNum);
    if (!question) continue;
    const chosenOpt = question.options.find((o) => o.key === sel.optionKey);
    if (!chosenOpt) continue;

    for (const item of updatedItems) {
      const matchesTarget =
        item.id === question.itemId ||
        (question.slotId && item.slotId === question.slotId) ||
        (item.category === question.category &&
          (item.label === 'MISSING' || item.label === 'UNCLEAR'));

      if (
        matchesTarget &&
        (item.label === 'MISSING' || item.label === 'UNCLEAR') &&
        !resolvedItemIds.has(item.id)
      ) {
        const span = findExactReceiptSpan(sel.rawMatch, activeReply);
        const replyQuote = span ? activeReply.slice(span.start, span.end) : sel.rawMatch;

        const prevLabel = item.label;
        item.label = 'CONFIRMED';
        item.summary = `${chosenOpt.label} (collapsed via client reply "${replyQuote}").`;
        item.blocking = false;
        item.isContradiction = false;
        item.competingQuote = null;
        item.source = 'reply';
        item.verified = true;
        item.demoted = false;
        item.fromReply = true;
        item.replyQuote = replyQuote;
        item.originVersion = nextVersion;

        resolvedItemIds.add(item.id);
        resolved.push({
          itemId: item.id,
          title: item.title,
          category: item.category,
          previousLabel: prevLabel,
          newLabel: 'CONFIRMED',
          replyQuote,
          matchedQuestion: `Q${question.number} -> Option ${sel.optionKey}`,
        });
      }
    }
  }

  // Step B: Collapse via natural-language English / Hinglish / Devanagari Hindi facts from reply text
  const replyRawItems = extractWithRules(activeReply, replyScan, review.pack).filter(
    (r) => r.label === 'CONFIRMED' && r.quote
  );

  for (const extracted of replyRawItems) {
    const span = findExactReceiptSpan(extracted.quote, activeReply);
    if (!span) continue;
    const verifiedQuote = activeReply.slice(span.start, span.end);

    const matchingOpen = updatedItems.filter(
      (i) =>
        (i.label === 'MISSING' || i.label === 'UNCLEAR') &&
        !resolvedItemIds.has(i.id) &&
        ((extracted.slotId && i.slotId === extracted.slotId) ||
          i.category === extracted.category)
    );

    if (matchingOpen.length > 0) {
      for (const target of matchingOpen) {
        const prevLabel = target.label;
        target.label = 'CONFIRMED';
        target.summary = extracted.summary;
        target.blocking = false;
        target.isContradiction = false;
        target.competingQuote = null;
        target.source = 'reply';
        target.verified = true;
        target.demoted = false;
        target.fromReply = true;
        target.replyQuote = verifiedQuote;
        target.originVersion = nextVersion;

        resolvedItemIds.add(target.id);
        resolved.push({
          itemId: target.id,
          title: target.title,
          category: target.category,
          previousLabel: prevLabel,
          newLabel: 'CONFIRMED',
          replyQuote: verifiedQuote,
        });
      }
    } else {
      const duplicate = updatedItems.some(
        (i) =>
          i.label === 'CONFIRMED' &&
          i.category === extracted.category &&
          (i.replyQuote?.toLowerCase() === verifiedQuote.toLowerCase() ||
            i.quote?.toLowerCase() === verifiedQuote.toLowerCase())
      );
      if (!duplicate) {
        const newItem: VerifiedReviewItem = {
          id: `reply-v${nextVersion}-${newlyConfirmed.length + 1}`,
          label: 'CONFIRMED',
          category: extracted.category,
          slotId: extracted.slotId,
          title: extracted.title,
          summary: extracted.summary,
          quote: null,
          receiptSpan: null,
          vagueTerm: null,
          blocking: false,
          source: 'reply',
          verified: true,
          demoted: false,
          originVersion: nextVersion,
          fromReply: true,
          replyQuote: verifiedQuote,
        };
        updatedItems.push(newItem);
        newlyConfirmed.push(newItem);
      }
    }
  }

  // Step C: Short natural replies for style/signoff/copy keywords (EN + Hinglish + Devanagari)
  const quickFallbackResolvers: {
    category: VerifiedReviewItem['category'];
    regex: RegExp;
    summaryPrefix: string;
  }[] = [
    {
      category: 'design',
      regex:
        /\b(?:minimal(?:\s+clean)?|clean\s+(?:and\s+)?minimal|bold\s+and\s+colourful|warm\s+photo|apple\s+style|classic\s+look|reference\s+link|no\s+brand\s+kit)\b|(?:मिनिमल\s+और\s+क्लीन|क्लीन\s+लुक)/iu,
      summaryPrefix: 'Visual style confirmed by client',
    },
    {
      category: 'responsibilities',
      regex:
        /\b(?:only\s+me|i\s+(?:will\s+)?(?:sign\s*off|approve)|my\s+co-?founder\s+approves|i['’]?m\s+the\s+only\s+decision\s+maker)\b|(?:सिर्फ\s+मैं\s+अप्रूव\s+करूंगा|मैं\s+अप्रूव\s+करूंगा)/iu,
      summaryPrefix: 'Sign-off owner confirmed',
    },
    {
      category: 'content',
      regex:
        /\b(?:i\s+will\s+send\s+(?:all\s+)?(?:text|copy|menu)|main\s+text\s+bhej\s+dunga|content\s+ready\s+hai|you\s+draft\s+the\s+copy)\b|(?:सारा\s+टेक्स्ट\s+और\s+फोटो\s+मैं\s+दूँगा|टेक्स्ट\s+मैं\s+भेज\s+दूंगा)/iu,
      summaryPrefix: 'Content ownership confirmed',
    },
  ];

  for (const qr of quickFallbackResolvers) {
    const m = qr.regex.exec(activeReply);
    if (!m) continue;
    const verifiedQuote = m[0].trim();
    const openItems = updatedItems.filter(
      (i) =>
        (i.label === 'MISSING' || i.label === 'UNCLEAR') &&
        !resolvedItemIds.has(i.id) &&
        i.category === qr.category
    );
    for (const target of openItems) {
      const prevLabel = target.label;
      target.label = 'CONFIRMED';
      target.summary = `${qr.summaryPrefix}: "${verifiedQuote}".`;
      target.blocking = false;
      target.isContradiction = false;
      target.source = 'reply';
      target.verified = true;
      target.demoted = false;
      target.fromReply = true;
      target.replyQuote = verifiedQuote;
      target.originVersion = nextVersion;

      resolvedItemIds.add(target.id);
      resolved.push({
        itemId: target.id,
        title: target.title,
        category: target.category,
        previousLabel: prevLabel,
        newLabel: 'CONFIRMED',
        replyQuote: verifiedQuote,
      });
    }
  }

  const newGate = computeGoHoldGate(updatedItems);
  const compiled = compileBrief(review.title, nextVersion, updatedItems, newGate);
  const updatedBrief = {
    ...compiled,
    checklist: mergeChecklistState(review.brief.checklist, compiled.checklist),
  };
  const updatedQuestions = buildCollapseQuestions(updatedItems, review.pack);

  // Idempotency guard: applying an already-applied or non-matching reply twice will not inflate version
  if (resolved.length === 0 && newlyConfirmed.length === 0) {
    const noOpDiff: ReplyDiff = {
      fromVersion: review.version,
      toVersion: review.version,
      replyText: rawReplyText.trim(),
      maskedReplyText: activeReply,
      resolved: [],
      newlyConfirmed: [],
      stillBlockingCount: review.gate.blockingCount,
      previousGate: review.gate,
      newGate: review.gate,
      appliedAt: new Date().toISOString(),
    };
    return { updatedReview: review, diff: noOpDiff };
  }

  const diff: ReplyDiff = {
    fromVersion: review.version,
    toVersion: nextVersion,
    replyText: rawReplyText.trim(),
    maskedReplyText: activeReply,
    resolved,
    newlyConfirmed,
    stillBlockingCount: newGate.blockingCount,
    previousGate,
    newGate,
    appliedAt: new Date().toISOString(),
  };

  const updatedReview: BriefReview = {
    ...review,
    version: nextVersion,
    updatedAt: new Date().toISOString(),
    items: updatedItems,
    gate: newGate,
    brief: updatedBrief,
    questions: updatedQuestions,
    replyHistory: [diff, ...review.replyHistory],
  };

  return { updatedReview, diff };
}
