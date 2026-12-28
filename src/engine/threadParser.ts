import type { ChatTurn, ParsedChatThread, ReceiptProvenance, TextSpan } from './types';

interface LineSlice {
  lineNumber: number;
  start: number;
  end: number;
  rawLine: string;
}

const RESERVED_FIELD_WORDS = new Set([
  'budget',
  'deadline',
  'date',
  'launch',
  'target',
  'pages',
  'page',
  'scope',
  'features',
  'feature',
  'website',
  'site',
  'app',
  'reference',
  'brand',
  'domain',
  'hosting',
  'note',
  'notes',
  'subject',
  'from',
  'to',
  'sent',
  'cc',
  'bcc',
  'http',
  'https',
  'mailto',
  'tel',
  'upi',
  'summary',
  'project',
  'deliverable',
  'deliverables',
  'timeline',
  'style',
  'design',
  'stack',
  'revision',
  'revisions',
  'system',
  'instruction',
  'instructions',
  'warning',
  'important',
  'بجٹ',
  'बजट',
  'डेडलाइन',
  'तारीख',
  'पेज',
  'फीचर्स',
  'नोट',
  'विषय',
]);

// e.g. [12/03/2026, 10:14:22 AM] Rohit Client: message OR [10:14 AM, 12/03/2026] [PHONE_1]: message
const WA_BRACKET_RE =
  /^\s*\[(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?,?\s+\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\]\s*([^:\n]{1,42}):\s*(.*)$/;

// e.g. 12/03/26, 10:14 am - Rohit Client: message
const WA_DASH_RE =
  /^\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\s*[-–—]\s*([^:\n]{1,42}):\s*(.*)$/;

// Email / Forwarded metadata banners (ignored for entity extraction so metadata dates don't become launch deadlines)
const EMAIL_HEADER_RE =
  /^\s*(?:[-]{3,}\s*Forwarded\s+message\s*[-]{3,}|[-]{3,}\s*Original\s+Message\s*[-]{3,}|(?:From|Sent|Date|To|Cc|Bcc|Reply-To)\s*:\s*.+|On\s+.{6,90}\s+wrote\s*:)\s*$/i;

const EMAIL_SUBJECT_RE = /^\s*Subject\s*:\s*(.+)$/i;

const WA_SYSTEM_BANNER_RE =
  /^\s*(?:Messages and calls are end-to-end encrypted.*|Forwarded(?:\s+many\s+times)?)\s*$/i;

// Dialogue speaker prefix: "Client: ...", "Rahul (Client): ...", "Me: ...", "ग्राहक: ..."
const DIALOGUE_SPEAKER_RE =
  /^\s*>?\s*([A-Za-z\p{Script=Devanagari}][A-Za-z0-9\p{Script=Devanagari}\s._()[\]-]{0,30})\s*:\s+(.+)$/u;

const EXPLICIT_SPEAKER_ROLE_RE =
  /\b(?:client|customer|founder|owner|buyer|lead|freelancer|builder|developer|dev|designer|agency|studio|me|you)\b|(?:ग्राहक|क्लाइंट|फ्रीलांसर|डेवलपर|मैं)/i;

const FREELANCER_ROLE_RE =
  /^(?:me|myself|freelancer|builder|developer|dev|designer|agency|studio|unfog|you|मैं|हम|फ्रीलांसर|डेवलपर)(?:\s*\(.*\))?$/i;

function splitLinesWithOffsets(text: string): LineSlice[] {
  const lines: LineSlice[] = [];
  let cursor = 0;
  let lineNum = 1;

  while (cursor <= text.length) {
    const nl = text.indexOf('\n', cursor);
    if (nl === -1) {
      lines.push({
        lineNumber: lineNum,
        start: cursor,
        end: text.length,
        rawLine: text.slice(cursor),
      });
      break;
    }
    const hasCr = nl > cursor && text[nl - 1] === '\r';
    const lineEnd = hasCr ? nl - 1 : nl;
    lines.push({
      lineNumber: lineNum,
      start: cursor,
      end: lineEnd,
      rawLine: text.slice(cursor, lineEnd),
    });
    cursor = nl + 1;
    lineNum += 1;
  }

  return lines;
}

function classifySenderRole(sender: string | null): 'client' | 'freelancer' | 'unknown' {
  if (!sender) return 'client';
  const cleaned = sender.trim();
  if (FREELANCER_ROLE_RE.test(cleaned) || /\b(?:freelancer|builder|developer|agency|me)\b/i.test(cleaned)) {
    return 'freelancer';
  }
  return 'client';
}

function isDialogueSpeakerCandidate(speakerRaw: string, totalLines: number): boolean {
  const clean = speakerRaw.trim();
  const firstToken = clean.split(/[\s(]+/)[0].toLowerCase();
  if (RESERVED_FIELD_WORDS.has(firstToken) || RESERVED_FIELD_WORDS.has(clean.toLowerCase())) {
    return false;
  }
  if (/^https?$/i.test(clean)) return false;
  if (EXPLICIT_SPEAKER_ROLE_RE.test(clean)) return true;
  if (/^\[(?:PHONE|EMAIL)_\d+\]$/i.test(clean)) return true;
  // Person-name style prefix in multi-line conversations (1-2 capitalized words or Devanagari name)
  if (
    totalLines >= 2 &&
    /^(?:[A-Z][a-z]{1,18}(?:\s+[A-Z][a-z]{1,18})?|\p{Script=Devanagari}{2,18})$/u.test(clean)
  ) {
    return true;
  }
  return false;
}

/**
 * Deterministic Multi-Turn Chat Thread & Email Normalizer.
 * Parses raw WhatsApp exports, forwarded email chains, and multi-turn dialogues
 * while keeping exact character offsets into `maskedText` so every extracted
 * quote still passes `findExactReceiptSpan()` 100% verbatim.
 */
export function parseChatThread(maskedText: string): ParsedChatThread {
  const lineSlices = splitLinesWithOffsets(maskedText);
  if (lineSlices.length === 0 || !maskedText.trim()) {
    return {
      isMultiTurn: false,
      format: 'single',
      turns: [],
      clientTurnCount: 0,
      freelancerTurnCount: 0,
      clientCorpusText: maskedText,
    };
  }

  let hasWhatsApp = false;
  let hasEmailHeaders = false;
  let dialogueMatches = 0;

  // First pass: check structural markers
  for (const ls of lineSlices) {
    const trimmed = ls.rawLine.trim();
    if (!trimmed) continue;
    if (WA_BRACKET_RE.test(ls.rawLine) || WA_DASH_RE.test(ls.rawLine)) {
      hasWhatsApp = true;
    } else if (EMAIL_HEADER_RE.test(ls.rawLine) || EMAIL_SUBJECT_RE.test(ls.rawLine)) {
      hasEmailHeaders = true;
    } else {
      const dm = DIALOGUE_SPEAKER_RE.exec(ls.rawLine);
      if (dm && isDialogueSpeakerCandidate(dm[1], lineSlices.length)) {
        dialogueMatches += 1;
      }
    }
  }

  const useDialogueMode = !hasWhatsApp && dialogueMatches >= 2;
  const turns: ChatTurn[] = [];
  let msgSeq = 0;

  const pushOrAppend = (
    ls: LineSlice,
    opts: {
      isNewHeader: boolean;
      sender: string | null;
      senderRole: ChatTurn['senderRole'];
      timestamp: string | null;
      bodyOffsetInLine: number;
    }
  ) => {
    const bodyStart = ls.start + opts.bodyOffsetInLine;
    const bodyEnd = ls.end;
    const bodySlice = maskedText.slice(bodyStart, bodyEnd);

    if (opts.isNewHeader || turns.length === 0 || turns[turns.length - 1].senderRole === 'system') {
      msgSeq += 1;
      turns.push({
        messageIndex: msgSeq,
        sender: opts.sender,
        senderRole: opts.senderRole,
        timestamp: opts.timestamp,
        lineStart: ls.lineNumber,
        lineEnd: ls.lineNumber,
        bodyStart,
        bodyEnd,
        bodyText: bodySlice,
      });
    } else {
      const prev = turns[turns.length - 1];
      prev.lineEnd = ls.lineNumber;
      prev.bodyEnd = bodyEnd;
      prev.bodyText = maskedText.slice(prev.bodyStart, prev.bodyEnd);
    }
  };

  for (const ls of lineSlices) {
    if (!ls.rawLine.trim()) {
      continue;
    }

    // System / Email metadata headers
    if (EMAIL_HEADER_RE.test(ls.rawLine) || WA_SYSTEM_BANNER_RE.test(ls.rawLine)) {
      hasEmailHeaders = hasEmailHeaders || EMAIL_HEADER_RE.test(ls.rawLine);
      turns.push({
        messageIndex: 0,
        sender: 'system',
        senderRole: 'system',
        timestamp: null,
        lineStart: ls.lineNumber,
        lineEnd: ls.lineNumber,
        bodyStart: ls.start,
        bodyEnd: ls.end,
        bodyText: ls.rawLine,
      });
      continue;
    }

    // Email Subject line: keep subject content as client context!
    const subjMatch = EMAIL_SUBJECT_RE.exec(ls.rawLine);
    if (subjMatch) {
      hasEmailHeaders = true;
      const bodyIdx = ls.rawLine.indexOf(subjMatch[1]);
      pushOrAppend(ls, {
        isNewHeader: true,
        sender: 'Email Subject',
        senderRole: 'client',
        timestamp: null,
        bodyOffsetInLine: Math.max(0, bodyIdx),
      });
      continue;
    }

    // WhatsApp Bracket line
    const waBracket = WA_BRACKET_RE.exec(ls.rawLine);
    if (waBracket) {
      const [, ts, sender, rest] = waBracket;
      const bodyIdx = rest.length > 0 ? ls.rawLine.lastIndexOf(rest) : ls.rawLine.length;
      pushOrAppend(ls, {
        isNewHeader: true,
        sender: sender.trim(),
        senderRole: classifySenderRole(sender),
        timestamp: ts.trim(),
        bodyOffsetInLine: Math.max(0, bodyIdx),
      });
      continue;
    }

    // WhatsApp Dash line
    const waDash = WA_DASH_RE.exec(ls.rawLine);
    if (waDash) {
      const [, ts, sender, rest] = waDash;
      const bodyIdx = rest.length > 0 ? ls.rawLine.lastIndexOf(rest) : ls.rawLine.length;
      pushOrAppend(ls, {
        isNewHeader: true,
        sender: sender.trim(),
        senderRole: classifySenderRole(sender),
        timestamp: ts.trim(),
        bodyOffsetInLine: Math.max(0, bodyIdx),
      });
      continue;
    }

    // Dialogue prefix line
    if (useDialogueMode) {
      const dm = DIALOGUE_SPEAKER_RE.exec(ls.rawLine);
      if (dm && isDialogueSpeakerCandidate(dm[1], lineSlices.length)) {
        const [, speaker, rest] = dm;
        const bodyIdx = ls.rawLine.lastIndexOf(rest);
        pushOrAppend(ls, {
          isNewHeader: true,
          sender: speaker.trim(),
          senderRole: classifySenderRole(speaker),
          timestamp: null,
          bodyOffsetInLine: Math.max(0, bodyIdx),
        });
        continue;
      }
    }

    // Email quoted line `> ...`: strip leading `>` for bodyStart while keeping exact slice!
    if (hasEmailHeaders && /^\s*>+\s*\S/.test(ls.rawLine)) {
      const contentMatch = /^\s*>+\s*/.exec(ls.rawLine);
      const offset = contentMatch ? contentMatch[0].length : 0;
      pushOrAppend(ls, {
        isNewHeader: true,
        sender: 'Quoted Thread',
        senderRole: 'client',
        timestamp: null,
        bodyOffsetInLine: offset,
      });
      continue;
    }

    // Regular continuation or single-message line
    pushOrAppend(ls, {
      isNewHeader: false,
      sender: null,
      senderRole: 'client',
      timestamp: null,
      bodyOffsetInLine: 0,
    });
  }

  // Re-number non-system turns cleanly 1..K
  let userTurnCounter = 0;
  for (const t of turns) {
    if (t.senderRole !== 'system') {
      userTurnCounter += 1;
      t.messageIndex = userTurnCounter;
    }
  }

  const nonSystemTurns = turns.filter((t) => t.senderRole !== 'system');
  const clientTurns = nonSystemTurns.filter((t) => t.senderRole === 'client');
  const freelancerTurns = nonSystemTurns.filter((t) => t.senderRole === 'freelancer');

  const format: ParsedChatThread['format'] = hasWhatsApp
    ? 'whatsapp'
    : hasEmailHeaders
      ? 'email'
      : useDialogueMode
        ? 'dialogue'
        : 'single';

  const isMultiTurn = format !== 'single' || nonSystemTurns.length > 1;

  // Build clientCorpusText from client turns (falling back to all non-system turns if every line looked like freelancer)
  const effectiveTurns = clientTurns.length > 0 ? clientTurns : nonSystemTurns;
  const clientCorpusText =
    effectiveTurns.length > 0
      ? effectiveTurns.map((t) => t.bodyText.trim()).filter(Boolean).join('\n')
      : maskedText;

  return {
    isMultiTurn,
    format,
    turns,
    clientTurnCount: clientTurns.length,
    freelancerTurnCount: freelancerTurns.length,
    clientCorpusText,
  };
}

/**
 * Maps any verified character span `[start, end]` in `maskedText` to exact
 * 1-based line numbers and multi-turn chat message provenance (`Msg #2 · L3`).
 */
export function resolveSpanProvenance(
  span: TextSpan | null | undefined,
  maskedText: string,
  thread?: ParsedChatThread
): ReceiptProvenance | null {
  if (!span || !maskedText) return null;

  let line = 1;
  for (let i = 0; i < Math.min(span.start, maskedText.length); i += 1) {
    if (maskedText[i] === '\n') line += 1;
  }

  let endLine = line;
  for (let i = Math.max(0, span.start); i < Math.min(span.end, maskedText.length); i += 1) {
    if (maskedText[i] === '\n') endLine += 1;
  }

  const lineTag = endLine > line ? `L${line}–L${endLine}` : `L${line}`;

  if (thread && thread.turns.length > 0) {
    const matchedTurn = thread.turns.find(
      (t) =>
        t.senderRole !== 'system' &&
        ((span.start >= t.bodyStart && span.start <= t.bodyEnd) ||
          (line >= t.lineStart && line <= t.lineEnd))
    );

    if (matchedTurn && thread.isMultiTurn) {
      const who = matchedTurn.sender ? ` (${matchedTurn.sender})` : '';
      return {
        line,
        endLine,
        messageIndex: matchedTurn.messageIndex,
        sender: matchedTurn.sender,
        senderRole: matchedTurn.senderRole,
        timestamp: matchedTurn.timestamp,
        label: `Msg #${matchedTurn.messageIndex} · ${lineTag}${who}`,
      };
    }
  }

  return {
    line,
    endLine,
    label: `Line ${line}${endLine > line ? `–${endLine}` : ''}`,
  };
}
