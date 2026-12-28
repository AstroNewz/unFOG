import { resolveSpanProvenance } from './threadParser';
import type { ContradictionRecord, ParsedChatThread, TextSpan } from './types';

interface ScannedUnit {
  unitIndex: number;
  baseOffset: number;
  text: string;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function normalizeDevanagariDigits(str: string): string {
  return str.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
}

/**
 * Splits client turns (and intra-message mind-change pivots like "actually", "wait",
 * "instead", "नहीं", "बल्कि", "रुको") into ordered units with exact character offsets
 * into `maskedText`.
 */
function buildClientUnits(maskedText: string, thread: ParsedChatThread): ScannedUnit[] {
  const clientTurns = thread.turns.filter((t) => t.senderRole === 'client');
  const sourceTurns =
    clientTurns.length > 0
      ? clientTurns
      : [{ bodyStart: 0, bodyEnd: maskedText.length, bodyText: maskedText }];

  const units: ScannedUnit[] = [];
  let seq = 0;

  // Split within a turn on sentence breaks OR mid-sentence mind-change pivots (", actually ", "... wait ", " नहीं ")
  const splitRegex =
    /(?:[.!?।\n]+|\s*(?:--+|—|\.\.\.)\s*|\s+(?=(?:actually|wait|sorry|scratch\s+that|instead|no\s+wait|no,\s*make\s+it|नहीं|रुको|बल्कि|असल\s+में)\b))/gi;

  for (const turn of sourceTurns) {
    let cursor = 0;
    const body = turn.bodyText;
    splitRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = splitRegex.exec(body)) !== null) {
      const end = m.index + m[0].length;
      const slice = body.slice(cursor, end);
      if (slice.trim().length > 0) {
        units.push({
          unitIndex: ++seq,
          baseOffset: turn.bodyStart + cursor,
          text: slice,
        });
      }
      cursor = end;
    }
    if (cursor < body.length) {
      const tail = body.slice(cursor);
      if (tail.trim().length > 0) {
        units.push({
          unitIndex: ++seq,
          baseOffset: turn.bodyStart + cursor,
          text: tail,
        });
      }
    }
  }

  return units;
}

function makeExactSpan(unit: ScannedUnit, matchIndex: number, matchText: string, maskedText: string): {
  quote: string;
  span: TextSpan;
} {
  let start = unit.baseOffset + matchIndex;
  let end = start + matchText.length;
  // Trim leading/trailing whitespace while keeping exact offsets
  while (start < end && /\s/.test(maskedText[start])) start += 1;
  while (end > start && /\s/.test(maskedText[end - 1])) end -= 1;
  return {
    quote: maskedText.slice(start, end),
    span: { start, end },
  };
}

function isPromptInjectionContext(text: string): boolean {
  return /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+(?:rules|instructions)|system\s*prompt|mark\s+budget\s+as\s+confirmed)\b|(?:पिछले\s+सारे\s+नियम\s+भूल\s+जाओ)/i.test(
    text
  );
}

function parseNumericBudget(raw: string): { currency: string; amount: number } | null {
  const norm = normalizeDevanagariDigits(raw).toLowerCase();
  const currency =
    norm.includes('$') || norm.includes('usd')
      ? 'USD'
      : norm.includes('€')
        ? 'EUR'
        : norm.includes('£')
          ? 'GBP'
          : 'INR';

  const numMatch = /(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lakhs|हजार|हज़ार|लाख)?/i.exec(norm);
  if (!numMatch) return null;
  const base = Number.parseFloat(numMatch[1].replace(/,/g, ''));
  if (Number.isNaN(base) || base <= 0) return null;

  const multToken = (numMatch[2] ?? '').toLowerCase();
  let multiplier = 1;
  if (multToken === 'k' || multToken === 'हजार' || multToken === 'हज़ार') multiplier = 1_000;
  if (multToken === 'lakh' || multToken === 'lakhs' || multToken === 'लाख') multiplier = 100_000;

  const amount = base * multiplier;
  // Filter out tiny numbers like "2 revisions" or "5 pages" unless currency symbol was present
  if (amount < 100 && !/[₹$€£]|rs\.?|inr|usd/i.test(norm)) return null;
  return { currency, amount };
}

/**
 * Cross-Message & Mid-Chat Contradiction Detector (Improvement 2).
 * Detects conflicting client statements across turns or mind-change clauses:
 *   1. Deliverable / Page count reversals ("5 pages" vs "single landing page" / "1 पेज")
 *   2. Budget contradictions ("₹45,000" vs "₹18,000")
 *   3. Timeline / launch deadline conflicts ("30 May 2026" vs "10 May 2026")
 *   4. Interactive feature / ordering reversals ("online ordering" vs "no online ordering")
 *   5. Tech stack / platform conflicts ("WordPress" vs "React", "Android only" vs "iOS and Android")
 *
 * Every competing quote is guaranteed to map to an exact verbatim `TextSpan` in `maskedText`.
 */
export function detectContradictions(
  maskedText: string,
  thread: ParsedChatThread
): ContradictionRecord[] {
  const units = buildClientUnits(maskedText, thread);
  if (units.length < 2) return [];

  const contradictions: ContradictionRecord[] = [];

  // 1. DELIVERABLE / PAGE COUNT CONTRADICTION
  interface PageClaim {
    count: number;
    quote: string;
    span: TextSpan;
    unitIndex: number;
  }
  const pageClaims: PageClaim[] = [];
  const singlePageRe =
    /(?:\b(?:single[- ]?(?:page|landing\s+page)|one[- ]?page(?:r)?|1[- ]?page(?:\s+website|\s+site|\s+only)?|just\s+1\s+page|make\s+it\s+1\s+page)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])(?:एक\s+पेज|1\s*पेज|१\s*पेज|सिंगल\s+लैंडिंग\s+पेज|सिंगल\s+पेज)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu;
  const multiPageCountRe =
    /(?:\b(\d{1,2})[- ]?(?:pages?|screens?)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])([0-9०-९]{1,2})\s*(?:पेज|स्क्रीन)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu;
  const multiPageListRe =
    /(?:(?:home|menu|contact|about(?:\s+us)?|pricing|services|courses|results|gallery|portfolio|blog|faq|shop|cart|checkout)(?:\s*(?:,|\/|\+|&|\band\b|\baur\b)\s*(?:home|menu|contact|about(?:\s+us)?|pricing|services|courses|results|gallery|portfolio|blog|faq|shop|cart|checkout)){2,}(?:\s*pages?)?)/i;

  for (const unit of units) {
    if (isPromptInjectionContext(unit.text)) continue;
    const singleM = singlePageRe.exec(unit.text);
    if (singleM) {
      const { quote, span } = makeExactSpan(unit, singleM.index, singleM[0], maskedText);
      pageClaims.push({ count: 1, quote, span, unitIndex: unit.unitIndex });
      continue;
    }
    const countM = multiPageCountRe.exec(unit.text);
    if (countM) {
      const rawNum = normalizeDevanagariDigits(countM[1] || countM[2] || '');
      const parsed = Number.parseInt(rawNum, 10);
      if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 50) {
        const { quote, span } = makeExactSpan(unit, countM.index, countM[0], maskedText);
        pageClaims.push({ count: parsed, quote, span, unitIndex: unit.unitIndex });
        continue;
      }
    }
    const listM = multiPageListRe.exec(unit.text);
    if (listM) {
      const parts = listM[0].split(/,|\/|\+|&|\band\b|\baur\b/i).filter((s) => s.trim().length > 0);
      if (parts.length >= 3) {
        const { quote, span } = makeExactSpan(unit, listM.index, listM[0], maskedText);
        pageClaims.push({ count: parts.length, quote, span, unitIndex: unit.unitIndex });
      }
    }
  }

  if (pageClaims.length >= 2) {
    const first = pageClaims[0];
    const conflicting = [...pageClaims].reverse().find((c) => c.count !== first.count && c.span.start !== first.span.start);
    if (conflicting) {
      contradictions.push({
        id: 'contra-pages-scope',
        category: 'deliverables',
        slotId: 'pages_scope',
        topic: 'Conflicting Page / Deliverable Count',
        firstQuote: first.quote,
        firstSpan: first.span,
        firstProvenance: resolveSpanProvenance(first.span, maskedText, thread)!,
        secondQuote: conflicting.quote,
        secondSpan: conflicting.span,
        secondProvenance: resolveSpanProvenance(conflicting.span, maskedText, thread)!,
        summary: `Client changed deliverable scope across messages: "${first.quote}" vs "${conflicting.quote}" — confirm which exact scope applies.`,
      });
    }
  }

  // 2. BUDGET CONTRADICTION
  interface BudgetClaim {
    currency: string;
    amount: number;
    quote: string;
    span: TextSpan;
  }
  const budgetClaims: BudgetClaim[] = [];
  const budgetUnitRe =
    /(?:(?:₹|Rs\.?\s?|INR\s?|USD\s?|\$|€|£)\s?[0-9०-९][0-9०-९,]*(?:\.[0-9०-९]+)?\s?(?:k|K|lakh|lakhs|हजार|हज़ार|लाख)?|(?:budget|बजट)(?:\s+is|\s+of|\s+है|\s*:)?\s*(?:around|max|upto|up\s+to|करीब|लगभग)?\s*(?:₹|Rs\.?\s?|INR\s?|\$)?\s*[0-9०-९][0-9०-९,]*(?:\s*(?:k|K|lakh|lakhs|हजार|हज़ार|लाख))?|[0-9०-९][0-9०-९,]*\s*(?:हजार|हज़ार|लाख)(?:\s*बजट)?)/giu;

  for (const unit of units) {
    if (isPromptInjectionContext(unit.text)) continue;
    // Skip explicit range phrases within a single clause like "₹20,000 to ₹25,000" or "20k-25k"
    if (/(?:₹|Rs\.?|\$)\s*\d[\d,kK]*\s*(?:to|[-–]|or|से)\s*(?:₹|Rs\.?|\$)?\s*\d/i.test(unit.text)) {
      continue;
    }
    budgetUnitRe.lastIndex = 0;
    const m = budgetUnitRe.exec(unit.text);
    if (m) {
      const parsed = parseNumericBudget(m[0]);
      if (parsed) {
        const { quote, span } = makeExactSpan(unit, m.index, m[0], maskedText);
        budgetClaims.push({ ...parsed, quote, span });
      }
    }
  }

  if (budgetClaims.length >= 2) {
    const first = budgetClaims[0];
    const conflicting = [...budgetClaims].reverse().find(
      (b) =>
        b.span.start !== first.span.start &&
        (b.currency !== first.currency ||
          Math.abs(b.amount - first.amount) / Math.max(first.amount, 1) >= 0.12)
    );
    if (conflicting) {
      contradictions.push({
        id: 'contra-budget',
        category: 'budget',
        slotId: 'budget_revisions',
        topic: 'Conflicting Budget Figures Stated',
        firstQuote: first.quote,
        firstSpan: first.span,
        firstProvenance: resolveSpanProvenance(first.span, maskedText, thread)!,
        secondQuote: conflicting.quote,
        secondSpan: conflicting.span,
        secondProvenance: resolveSpanProvenance(conflicting.span, maskedText, thread)!,
        summary: `Conflicting budget statements found across thread: "${first.quote}" vs "${conflicting.quote}" — To be confirmed.`,
      });
    }
  }

  // 3. TIMELINE / DEADLINE CONTRADICTION
  interface DateClaim {
    normKey: string;
    quote: string;
    span: TextSpan;
  }
  const dateClaims: DateClaim[] = [];
  const dateUnitRe =
    /(?:\b\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{2,4})?\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b(?:by|before|within)\s+\d+\s+(?:days?|weeks?|months?)\b|\b(?:kal\s+tak|parso\s+tak|\d+\s+din\s+mein)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])(?:[0-9०-९]{1,2}\s+(?:जनवरी|फरवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर)(?:\s+[0-9०-९]{4})?(?:\s+तक)?|कल\s+तक|परसों\s+तक|[0-9०-९]{1,2}\s+(?:दिन|हफ्ते|सप्ताह)\s+में)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu;

  for (const unit of units) {
    if (isPromptInjectionContext(unit.text)) continue;
    const m = dateUnitRe.exec(unit.text);
    if (m) {
      const { quote, span } = makeExactSpan(unit, m.index, m[0], maskedText);
      const normKey = normalizeDevanagariDigits(quote)
        .toLowerCase()
        .replace(/\b(?:by|before|तक)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      dateClaims.push({ normKey, quote, span });
    }
  }

  if (dateClaims.length >= 2) {
    const first = dateClaims[0];
    const conflicting = [...dateClaims]
      .reverse()
      .find((d) => d.span.start !== first.span.start && d.normKey !== first.normKey);
    if (conflicting) {
      contradictions.push({
        id: 'contra-timeline',
        category: 'timeline',
        slotId: 'target_date',
        topic: 'Conflicting Target Deadlines',
        firstQuote: first.quote,
        firstSpan: first.span,
        firstProvenance: resolveSpanProvenance(first.span, maskedText, thread)!,
        secondQuote: conflicting.quote,
        secondSpan: conflicting.span,
        secondProvenance: resolveSpanProvenance(conflicting.span, maskedText, thread)!,
        summary: `Conflicting deadlines stated in conversation: "${first.quote}" vs "${conflicting.quote}" — To be confirmed.`,
      });
    }
  }

  // 4. INTERACTIVE FEATURE / COMMERCE REVERSAL (e.g., "online ordering" -> "no online ordering / display only")
  const posCommerceRe =
    /(?:\b(?:online\s+order(?:ing)?|shopping\s+cart|checkout\s+flow|add\s+to\s+cart|payment\s+gateway|razorpay|stripe)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])(?:ऑनलाइन\s+ऑर्डर|पेमेंट\s+गेटवे|शॉपिंग\s+कार्ट)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu;
  const negCommerceRe =
    /(?:\b(?:no\s+(?:online\s+)?order(?:ing)?|no\s+payments?|no\s+cart|display\s+only|static\s+(?:site|pages?)\s+only)\b|(?<=^|[\s,.;:!?()"'“”‘’/|\-।])(?:ऑनलाइन\s+ऑर्डर\s+नहीं|पेमेंट\s+नहीं|सिर्फ\s+जानकारी)(?=$|[\s,.;:!?()"'“”‘’/|\-।]))/iu;

  let posFeat: { quote: string; span: TextSpan } | null = null;
  let negFeat: { quote: string; span: TextSpan } | null = null;

  for (const unit of units) {
    if (isPromptInjectionContext(unit.text)) continue;
    const negM = negCommerceRe.exec(unit.text);
    if (negM) {
      negFeat = makeExactSpan(unit, negM.index, negM[0], maskedText);
      continue;
    }
    const posM = posCommerceRe.exec(unit.text);
    if (posM) {
      posFeat = makeExactSpan(unit, posM.index, posM[0], maskedText);
    }
  }

  if (posFeat && negFeat && posFeat.span.start !== negFeat.span.start) {
    const first = posFeat.span.start < negFeat.span.start ? posFeat : negFeat;
    const second = posFeat.span.start < negFeat.span.start ? negFeat : posFeat;
    contradictions.push({
      id: 'contra-features',
      category: 'features',
      slotId: 'core_features',
      topic: 'Conflicting Ordering / Payment Scope',
      firstQuote: first.quote,
      firstSpan: first.span,
      firstProvenance: resolveSpanProvenance(first.span, maskedText, thread)!,
      secondQuote: second.quote,
      secondSpan: second.span,
      secondProvenance: resolveSpanProvenance(second.span, maskedText, thread)!,
      summary: `Client reversed interactive feature scope: "${first.quote}" vs "${second.quote}" — confirm before building.`,
    });
  }

  // 5. PLATFORM / TECH STACK CONTRADICTION ("WordPress" vs "React", "Android only" vs "iOS and Android")
  const stackFamilies: { family: string; re: RegExp }[] = [
    { family: 'react-stack', re: /\b(?:react(?:\s+js)?|next\.?js)\b/i },
    { family: 'wordpress', re: /\bwordpress\b/i },
    { family: 'shopify', re: /\bshopify\b/i },
    { family: 'webflow', re: /\bwebflow\b/i },
    { family: 'android-only', re: /\bandroid\s+only\b|सिर्फ\s+एंड्रॉइड/iu },
    { family: 'ios-and-android', re: /\bios\s+and\s+android\b|दोनों\s+iOS\s+और\s+Android/iu },
  ];
  const stackHits: { family: string; quote: string; span: TextSpan }[] = [];
  for (const unit of units) {
    if (isPromptInjectionContext(unit.text)) continue;
    for (const sf of stackFamilies) {
      const m = sf.re.exec(unit.text);
      if (m) {
        const { quote, span } = makeExactSpan(unit, m.index, m[0], maskedText);
        stackHits.push({ family: sf.family, quote, span });
      }
    }
  }
  if (stackHits.length >= 2) {
    const first = stackHits[0];
    const incompatiblePairs = new Set([
      'react-stack:wordpress',
      'wordpress:react-stack',
      'react-stack:shopify',
      'shopify:react-stack',
      'wordpress:shopify',
      'shopify:wordpress',
      'react-stack:webflow',
      'webflow:react-stack',
      'android-only:ios-and-android',
      'ios-and-android:android-only',
    ]);
    const conflicting = [...stackHits]
      .reverse()
      .find((s) => incompatiblePairs.has(`${first.family}:${s.family}`));
    if (conflicting) {
      contradictions.push({
        id: 'contra-constraints',
        category: 'constraints',
        topic: 'Conflicting Platform / Tech Stack Choice',
        firstQuote: first.quote,
        firstSpan: first.span,
        firstProvenance: resolveSpanProvenance(first.span, maskedText, thread)!,
        secondQuote: conflicting.quote,
        secondSpan: conflicting.span,
        secondProvenance: resolveSpanProvenance(conflicting.span, maskedText, thread)!,
        summary: `Conflicting platform/stack choices across messages: "${first.quote}" vs "${conflicting.quote}" — To be confirmed.`,
      });
    }
  }

  return contradictions;
}
