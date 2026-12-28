import { z } from 'zod';
import { maskPiiInBrowser } from './scanner';
import {
  ProjectPackSchema,
  ReviewCategorySchema,
  type BriefReview,
  type ProjectPack,
  type ReviewCategory,
} from './types';

const QUESTION_SALT = 'unfog-r3-question-link-v1::no-receipt-no-fact';
const REPLY_SALT = 'unfog-r3-signed-reply-v1::no-receipt-no-fact';

export interface ShareableQuestionItem {
  number: number;
  itemId: string;
  slotId?: string;
  category: ReviewCategory;
  blocking: boolean;
  quote?: string | null;
  isContradiction?: boolean;
  inputHint: 'standard' | 'date' | 'budget';
  promptEn: string;
  promptHinglish: string;
  options: [string, string, string];
}

export interface ShareableQuestionPayload {
  v: 1;
  reviewId: string;
  briefVersion: number;
  title: string;
  pack: ProjectPack;
  tone: 'en' | 'hinglish';
  maskedContext: string;
  createdAt: string;
  questions: ShareableQuestionItem[];
}

export interface ClientQuestionAnswer {
  number: number;
  itemId: string;
  slotId?: string;
  category: ReviewCategory;
  choice: 'A' | 'B' | 'C';
  chosenLabel: string;
  exactValue?: string;
}

export interface SignedClientReplyPayload {
  v: 1;
  reviewId: string;
  fromVersion: number;
  title: string;
  pack: ProjectPack;
  maskedContext?: string;
  answeredAt: string;
  clientNote?: string;
  answers: ClientQuestionAnswer[];
}

// Compact wire tuple schemas for short URL hashes
const CompactQuestionTupleSchema = z.tuple([
  z.number().int().min(1).max(30), // 0: number
  z.string().min(1).max(80), // 1: itemId
  z.string().max(40), // 2: slotId ('' if none)
  ReviewCategorySchema, // 3: category
  z.union([z.literal(0), z.literal(1)]), // 4: blocking
  z.string().max(180), // 5: quote ('' if none)
  z.union([z.literal(0), z.literal(1)]), // 6: isContradiction
  z.enum(['s', 'd', 'b']), // 7: inputHint
  z.string().min(1).max(260), // 8: promptEn
  z.string().min(1).max(260), // 9: promptHinglish
  z.tuple([z.string().max(180), z.string().max(180), z.string().max(180)]), // 10: [A, B, C]
]);

const CompactShareWireSchema = z.object({
  v: z.literal(1),
  r: z.string().min(1).max(80),
  bv: z.number().int().min(1).max(99),
  t: z.string().min(1).max(140),
  p: ProjectPackSchema,
  ln: z.enum(['en', 'hi']),
  c: z.string().max(260),
  ts: z.string().max(40),
  q: z.array(CompactQuestionTupleSchema).min(1).max(20),
});

const CompactAnswerTupleSchema = z.tuple([
  z.number().int().min(1).max(30), // 0: number
  z.string().min(1).max(80), // 1: itemId
  z.string().max(40), // 2: slotId
  ReviewCategorySchema, // 3: category
  z.enum(['A', 'B', 'C']), // 4: choice
  z.string().min(1).max(200), // 5: chosenLabel
  z.string().max(180), // 6: exactValue ('' if none)
]);

const CompactReplyWireSchema = z.object({
  v: z.literal(1),
  r: z.string().min(1).max(80),
  fv: z.number().int().min(1).max(99),
  t: z.string().min(1).max(140),
  p: ProjectPackSchema,
  c: z.string().max(260).optional(),
  ts: z.string().max(40),
  n: z.string().max(240),
  a: z.array(CompactAnswerTupleSchema).min(1).max(20),
});

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUtf8(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const full = padded + '='.repeat(padLen);

  if (typeof atob === 'function') {
    const bin = atob(full);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(full, 'base64').toString('utf8');
}

/**
 * Deterministic 64-bit dual-lane integrity signature (16 hex chars) computed over
 * the canonical Base64URL payload + domain-separated salt. Any single-bit mutation
 * in payload or signature fails verification deterministically without server state.
 */
export function computeStatelessSignature(payloadB64: string, salt: string): string {
  const data = new TextEncoder().encode(`${salt}|${payloadB64}|${payloadB64.length}`);
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;

  for (let i = 0; i < data.length; i += 1) {
    const byte = data[i];
    h1 ^= byte;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= byte ^ ((i & 0xff) * 0x9e);
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }

  // Final avalanche mix
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;

  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0xc2b2ae35);
  h2 ^= h2 >>> 16;

  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}`;
}

/**
 * Builds a zero-account, zero-DB Shareable Client Answer Link (`/reply#ufq1.<payload>.<sig>`).
 * Strictly re-masks PII on every field so raw client emails/phones/UPI IDs never enter the URL.
 */
export function buildClientAnswerLink(
  review: BriefReview,
  options: {
    origin?: string;
    tone?: 'en' | 'hinglish';
    onlyBlocking?: boolean;
  } = {}
): {
  hashToken: string;
  relativeUrl: string;
  fullUrl: string;
  questionCount: number;
} | null {
  const activeQuestions = review.questions.filter((q) =>
    options.onlyBlocking ? q.blocking : q.selected
  );
  const targetQuestions =
    activeQuestions.length > 0 ? activeQuestions : review.questions;

  if (targetQuestions.length === 0) {
    return null;
  }

  const safeTitle = maskPiiInBrowser(review.title).maskedText.slice(0, 120);
  const safeContext = maskPiiInBrowser(review.scan.maskedText)
    .maskedText.replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  const tone = options.tone ?? (review.hinglishMode ? 'hinglish' : 'en');

  const wire: z.infer<typeof CompactShareWireSchema> = {
    v: 1,
    r: review.id,
    bv: review.version,
    t: safeTitle,
    p: review.pack,
    ln: tone === 'hinglish' ? 'hi' : 'en',
    c: safeContext,
    ts: review.updatedAt.slice(0, 19),
    q: targetQuestions.slice(0, 16).map((q) => [
      q.number,
      q.itemId,
      q.slotId ?? '',
      q.category,
      q.blocking ? 1 : 0,
      q.quote ? maskPiiInBrowser(q.quote).maskedText.slice(0, 160) : '',
      q.isContradiction ? 1 : 0,
      q.inputHint === 'date' ? 'd' : q.inputHint === 'budget' ? 'b' : 's',
      q.promptEn.slice(0, 250),
      q.promptHinglish.slice(0, 250),
      [
        q.options[0].label.slice(0, 175),
        q.options[1].label.slice(0, 175),
        q.options[2].label.slice(0, 175),
      ],
    ]),
  };

  const payloadB64 = utf8ToBase64Url(JSON.stringify(wire));
  const sig = computeStatelessSignature(payloadB64, QUESTION_SALT);
  const hashToken = `ufq1.${payloadB64}.${sig}`;
  const relativeUrl = `/reply#${hashToken}`;
  const origin =
    options.origin ??
    (typeof window !== 'undefined' ? window.location.origin : 'https://unfog.vercel.app');

  return {
    hashToken,
    relativeUrl,
    fullUrl: `${origin.replace(/\/$/, '')}${relativeUrl}`,
    questionCount: wire.q.length,
  };
}

/**
 * Verifies integrity signature and decodes a `/reply#ufq1.<payload>.<sig>` share link.
 */
export function decodeClientAnswerLink(
  rawHashOrUrl: string
): { ok: true; payload: ShareableQuestionPayload; signature: string } | { ok: false; error: string } {
  const cleaned = rawHashOrUrl.trim();
  const tokenMatch = /ufq1\.([A-Za-z0-9_-]+)\.([0-9a-f]{16})/.exec(cleaned);
  if (!tokenMatch) {
    return {
      ok: false,
      error: 'Missing or invalid UnFOG Client Answer token (expected ufq1.<payload>.<sig>).',
    };
  }

  const [, payloadB64, providedSig] = tokenMatch;
  const expectedSig = computeStatelessSignature(payloadB64, QUESTION_SALT);
  if (providedSig !== expectedSig) {
    return {
      ok: false,
      error: 'Integrity signature check failed — this client link was modified or truncated.',
    };
  }

  try {
    const jsonStr = base64UrlToUtf8(payloadB64);
    const parsed = CompactShareWireSchema.safeParse(JSON.parse(jsonStr));
    if (!parsed.success) {
      return { ok: false, error: 'Decoded link payload failed schema verification.' };
    }

    const d = parsed.data;
    const payload: ShareableQuestionPayload = {
      v: 1,
      reviewId: d.r,
      briefVersion: d.bv,
      title: d.t,
      pack: d.p,
      tone: d.ln === 'hi' ? 'hinglish' : 'en',
      maskedContext: d.c,
      createdAt: d.ts,
      questions: d.q.map((tuple) => ({
        number: tuple[0],
        itemId: tuple[1],
        slotId: tuple[2] || undefined,
        category: tuple[3],
        blocking: tuple[4] === 1,
        quote: tuple[5] || null,
        isContradiction: tuple[6] === 1,
        inputHint: tuple[7] === 'd' ? 'date' : tuple[7] === 'b' ? 'budget' : 'standard',
        promptEn: tuple[8],
        promptHinglish: tuple[9],
        options: tuple[10],
      })),
    };

    return { ok: true, payload, signature: providedSig };
  } catch {
    return { ok: false, error: 'Corrupted Base64URL payload in Client Answer Link.' };
  }
}

/**
 * Encodes the client's tapped A/B/C selections (and optional exact date/budget inputs)
 * into a compact signed reply receipt token (`ufr1.<payload>.<sig>`), a 1-click Studio
 * collapse URL (`/app?draft=<id>#reply=ufr1...`), and a human-readable WhatsApp receipt block.
 */
export function buildSignedClientReplyReceipt(
  questionPayload: ShareableQuestionPayload,
  answers: ClientQuestionAnswer[],
  options: {
    clientNote?: string;
    origin?: string;
  } = {}
): {
  token: string;
  signature: string;
  studioCollapsePath: string;
  studioCollapseUrl: string;
  receiptMessage: string;
} {
  const safeNote = options.clientNote
    ? maskPiiInBrowser(options.clientNote.trim()).maskedText.slice(0, 220)
    : '';

  const sanitizedAnswers = answers.map((ans) => ({
    ...ans,
    exactValue: ans.exactValue
      ? maskPiiInBrowser(ans.exactValue.trim()).maskedText.slice(0, 160)
      : '',
  }));

  const wire: z.infer<typeof CompactReplyWireSchema> = {
    v: 1,
    r: questionPayload.reviewId,
    fv: questionPayload.briefVersion,
    t: questionPayload.title,
    p: questionPayload.pack,
    c: questionPayload.maskedContext || '',
    ts: new Date().toISOString().slice(0, 19),
    n: safeNote,
    a: sanitizedAnswers.map((a) => [
      a.number,
      a.itemId,
      a.slotId ?? '',
      a.category,
      a.choice,
      a.chosenLabel.slice(0, 195),
      a.exactValue ?? '',
    ]),
  };

  const payloadB64 = utf8ToBase64Url(JSON.stringify(wire));
  const signature = computeStatelessSignature(payloadB64, REPLY_SALT);
  const token = `ufr1.${payloadB64}.${signature}`;

  const origin =
    options.origin ??
    (typeof window !== 'undefined' ? window.location.origin : 'https://unfog.vercel.app');
  const studioCollapsePath = `/app?draft=${encodeURIComponent(questionPayload.reviewId)}#reply=${token}`;
  const studioCollapseUrl = `${origin.replace(/\/$/, '')}${studioCollapsePath}`;

  const lines: string[] = [
    `[UNFOG SIGNED REPLY · v1 · sig:${signature.slice(0, 8)}]`,
    `Project: ${questionPayload.title}`,
  ];
  for (const a of sanitizedAnswers) {
    const exactSuffix = a.exactValue ? ` [Exact: ${a.exactValue}]` : '';
    lines.push(`Q${a.number} (${a.choice}): ${a.chosenLabel}${exactSuffix}`);
  }
  if (safeNote) {
    lines.push(`Note: ${safeNote}`);
  }
  lines.push(`Receipt: ${token}`);

  return {
    token,
    signature,
    studioCollapsePath,
    studioCollapseUrl,
    receiptMessage: lines.join('\n'),
  };
}

/**
 * Extracts and verifies a signed `ufr1.<payload>.<sig>` client reply token from
 * any pasted WhatsApp message, raw token string, or `#reply=...` URL hash.
 */
export function verifySignedClientReplyReceipt(
  rawInput: string
):
  | { ok: true; payload: SignedClientReplyPayload; token: string; signature: string }
  | { ok: false; hasTokenAttempt: boolean; error: string } {
  const cleaned = rawInput.trim();
  const hasAttempt = cleaned.includes('ufr1.');
  const match = /ufr1\.([A-Za-z0-9_-]+)\.([0-9a-f]{16})/.exec(cleaned);
  if (!match) {
    return {
      ok: false,
      hasTokenAttempt: hasAttempt,
      error: 'No valid ufr1.<payload>.<sig> signed reply token found.',
    };
  }

  const [fullToken, payloadB64, providedSig] = match;
  const expectedSig = computeStatelessSignature(payloadB64, REPLY_SALT);
  if (providedSig !== expectedSig) {
    return {
      ok: false,
      hasTokenAttempt: true,
      error: 'Signed reply integrity check failed — receipt token was altered or corrupted.',
    };
  }

  try {
    const jsonStr = base64UrlToUtf8(payloadB64);
    const parsed = CompactReplyWireSchema.safeParse(JSON.parse(jsonStr));
    if (!parsed.success) {
      return {
        ok: false,
        hasTokenAttempt: true,
        error: 'Signed reply payload failed strict Zod schema validation.',
      };
    }

    const d = parsed.data;
    const payload: SignedClientReplyPayload = {
      v: 1,
      reviewId: d.r,
      fromVersion: d.fv,
      title: d.t,
      pack: d.p,
      maskedContext: d.c || undefined,
      answeredAt: d.ts,
      clientNote: d.n || undefined,
      answers: d.a.map((tuple) => ({
        number: tuple[0],
        itemId: tuple[1],
        slotId: tuple[2] || undefined,
        category: tuple[3],
        choice: tuple[4],
        chosenLabel: tuple[5],
        exactValue: tuple[6] || undefined,
      })),
    };

    return {
      ok: true,
      payload,
      token: fullToken,
      signature: providedSig,
    };
  } catch {
    return {
      ok: false,
      hasTokenAttempt: true,
      error: 'Signed reply Base64URL payload could not be decoded.',
    };
  }
}
