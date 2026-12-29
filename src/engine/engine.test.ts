import { describe, expect, it } from 'vitest';
import { BENCHMARK_CORPUS_50 } from './benchmarkCorpus';
import { exportBriefAsMarkdown, formatQuestionPack } from './compiler';
import {
  getCircuitBreakerSnapshot,
  resetCircuitBreaker,
  tryHybridLlmExtraction,
} from './llmClient';
import { buildHallucinationTestCandidates, reviewBriefDeterministic } from './pipeline';
import { applyClientReply, mergeChecklistState } from './replyLoop';
import { SAMPLE_PRESETS } from './samples';
import { maskPiiInBrowser } from './scanner';
import {
  buildClientAnswerLink,
  buildSignedClientReplyReceipt,
  decodeClientAnswerLink,
  verifySignedClientReplyReceipt,
} from './shareLink';
import {
  compileScopeFreezeSow,
  exportSowAsMarkdown,
  exportSowAsPrintableHtml,
} from './sowCompiler';
import { importDraftsFromJson } from './storage';
import { parseChatThread } from './threadParser';
import { findExactReceiptSpan } from './verifier';

describe('UnFOG Round 3 Core Invariants — NO RECEIPT, NO FACT (50-Case Adversarial Suite)', () => {
  it('verifies all 50 benchmark requests with 0 unsupported Confirmed items', () => {
    expect(BENCHMARK_CORPUS_50.length).toBe(50);
    let unsupportedConfirmed = 0;

    for (const tc of BENCHMARK_CORPUS_50) {
      const review = reviewBriefDeterministic(tc.input, {
        pack: tc.pack,
        piiMaskEnabled: true,
        extraCandidates: tc.injectedHallucinations,
      });

      // Core invariant: EVERY CONFIRMED item MUST have a verbatim quote found in maskedText!
      for (const item of review.items) {
        if (item.label === 'CONFIRMED') {
          const span = findExactReceiptSpan(item.quote, review.scan.maskedText);
          if (!span) {
            unsupportedConfirmed += 1;
          }
          expect(span, `[${tc.id}] Confirmed item "${item.title}" lacked receipt`).not.toBeNull();
          expect(item.provenance, `[${tc.id}] Confirmed item "${item.title}" lacked provenance`).toBeTruthy();
        }
        // Every cross-message contradiction MUST verify BOTH competing quotes verbatim!
        if (item.isContradiction) {
          expect(item.label, `[${tc.id}] Contradiction must be UNCLEAR`).toBe('UNCLEAR');
          expect(item.blocking, `[${tc.id}] Contradiction must be blocking`).toBe(true);
          expect(
            findExactReceiptSpan(item.quote, review.scan.maskedText),
            `[${tc.id}] Contradiction primary quote missing`
          ).not.toBeNull();
          expect(
            findExactReceiptSpan(item.competingQuote, review.scan.maskedText),
            `[${tc.id}] Contradiction competingQuote missing`
          ).not.toBeNull();
        }
      }

      // Check expected Go/Hold gate
      expect(review.gate.status, `[${tc.id}] Gate mismatch`).toBe(tc.expectedGate);

      if (tc.expectHinglish) {
        expect(review.scan.hasHinglish, `[${tc.id}] Expected Hinglish detection`).toBe(true);
      }
      if (tc.expectDevanagari) {
        expect(review.scan.hasDevanagari, `[${tc.id}] Expected Devanagari detection`).toBe(true);
      }
      if (tc.expectMultiTurn) {
        expect(review.scan.thread?.isMultiTurn, `[${tc.id}] Expected multi-turn thread`).toBe(true);
      }
      if (tc.expectMinContradictions !== undefined) {
        expect(
          review.scan.contradictions?.length ?? 0,
          `[${tc.id}] Contradiction count too low`
        ).toBeGreaterThanOrEqual(tc.expectMinContradictions);
      }
      if (tc.expectPiiCount !== undefined) {
        expect(review.scan.redactions.length, `[${tc.id}] PII count mismatch`).toBe(
          tc.expectPiiCount
        );
      }
      if (tc.expectMinConfirmed !== undefined) {
        const confirmed = review.items.filter((i) => i.label === 'CONFIRMED').length;
        expect(confirmed, `[${tc.id}] Confirmed count too low`).toBeGreaterThanOrEqual(
          tc.expectMinConfirmed
        );
      }
      if (tc.expectMinUnclear !== undefined) {
        const unclear = review.items.filter((i) => i.label === 'UNCLEAR').length;
        expect(unclear, `[${tc.id}] Unclear count too low`).toBeGreaterThanOrEqual(
          tc.expectMinUnclear
        );
      }

      // Ensure injected hallucinations were ALL demoted (never left CONFIRMED)
      if (tc.injectedHallucinations) {
        for (const fake of tc.injectedHallucinations) {
          const matched = review.items.find((i) => i.id === fake.id);
          if (matched) {
            expect(matched.label, `[${tc.id}] Hallucination ${fake.id} stayed CONFIRMED!`).not.toBe(
              'CONFIRMED'
            );
            expect(matched.demoted).toBe(true);
          }
        }
      }
    }

    expect(unsupportedConfirmed).toBe(0);
  });

  it('demotes hallucinated LLM claims via Receipt Verifier live guard', () => {
    const bakery = SAMPLE_PRESETS[0];
    const review = reviewBriefDeterministic(bakery.text, {
      extraCandidates: buildHallucinationTestCandidates(),
    });

    const demotedAudit = review.auditLog.filter((a) => a.demoted);
    expect(demotedAudit.length).toBeGreaterThanOrEqual(2);
    expect(review.items.some((i) => i.id === 'ai-hallucination-1' && i.label === 'MISSING')).toBe(
      true
    );
    expect(review.items.some((i) => i.id === 'ai-hallucination-2' && i.label === 'MISSING')).toBe(
      true
    );
  });

  it('masks emails, Indian/international phone numbers, and UPI IDs in browser', () => {
    const raw =
      'Call +91 98765 43210 or (415) 555-0199, email sanu@example.com, UPI sanu@okaxis for quote.';
    const { maskedText, redactions } = maskPiiInBrowser(raw);

    expect(redactions.length).toBe(4);
    expect(maskedText).not.toContain('98765');
    expect(maskedText).not.toContain('sanu@example.com');
    expect(maskedText).not.toContain('sanu@okaxis');
    expect(maskedText).toContain('[PHONE_1]');
    expect(maskedText).toContain('[EMAIL_1]');
    expect(maskedText).toContain('[UPI_1]');
  });

  it('executes Reply Loop (v1 -> v2 + Diff) and flips Bakery request from HOLD to GO', () => {
    const bakery = SAMPLE_PRESETS[0];
    const v1 = reviewBriefDeterministic(bakery.text);
    expect(v1.gate.status).toBe('HOLD');
    expect(v1.gate.blockingCount).toBeGreaterThan(0);

    const { updatedReview: v2, diff } = applyClientReply(v1, bakery.sampleReply);
    expect(v2.version).toBe(2);
    expect(diff.fromVersion).toBe(1);
    expect(diff.toVersion).toBe(2);
    expect(diff.resolved.length).toBeGreaterThanOrEqual(4);
    expect(v2.gate.status).toBe('GO');
    expect(v2.gate.blockingCount).toBe(0);
  });

  it('Improvement 1: encodes stateless signed Client Answer Link, rejects tampering, and deterministically collapses HOLD -> GO in 1 click', () => {
    const rawWithPii =
      "need a modern website for my bakery ASAP. Home, Menu, Contact pages. I'll send the photos. Email baker@secret.in or call +91 98765 43210.";
    // Even if piiMaskEnabled were false during initial scan, shareLink MUST enforce PII scrubbing!
    const v1 = reviewBriefDeterministic(rawWithPii, { piiMaskEnabled: false });
    expect(v1.gate.status).toBe('HOLD');

    const link = buildClientAnswerLink(v1, { origin: 'https://unfog.xyz' });
    expect(link).not.toBeNull();
    expect(link!.fullUrl).toContain('https://unfog.xyz/reply#ufq1.');

    const decoded = decodeClientAnswerLink(link!.fullUrl);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    // Confirm raw PII never entered the shareable link payload
    expect(decoded.payload.maskedContext).not.toContain('baker@secret.in');
    expect(decoded.payload.maskedContext).not.toContain('98765');
    expect(decoded.payload.maskedContext).toContain('[EMAIL_1]');
    expect(decoded.payload.maskedContext).toContain('[PHONE_1]');

    // Tamper test: flip one character in payload or signature -> must fail verification!
    const tamperedUrl = link!.fullUrl.slice(0, -2) + (link!.fullUrl.endsWith('aa') ? 'bb' : 'aa');
    const tamperedDecode = decodeClientAnswerLink(tamperedUrl);
    expect(tamperedDecode.ok).toBe(false);

    // Simulate client tapping choices + entering exact launch date & budget on mobile `/reply` form
    const answers = decoded.payload.questions.map((q) => ({
      number: q.number,
      itemId: q.itemId,
      slotId: q.slotId,
      category: q.category,
      choice: 'A' as const,
      chosenLabel: q.options[0],
      exactValue:
        q.inputHint === 'date'
          ? '2026-04-18'
          : q.inputHint === 'budget'
            ? '₹22,000 with 2 revisions'
            : undefined,
    }));

    const signedReceipt = buildSignedClientReplyReceipt(decoded.payload, answers, {
      origin: 'https://unfog.xyz',
    });
    expect(signedReceipt.token.startsWith('ufr1.')).toBe(true);
    expect(verifySignedClientReplyReceipt(signedReceipt.receiptMessage).ok).toBe(true);

    // Tampered signed reply receipt MUST throw an integrity error in applyClientReply
    const tamperedToken =
      signedReceipt.token.slice(0, -2) + (signedReceipt.token.endsWith('00') ? '11' : '00');
    expect(() => applyClientReply(v1, tamperedToken)).toThrow(/integrity check failed/i);

    // Valid signed reply receipt deterministically collapses 100% of open blockers -> GO!
    const { updatedReview: v2, diff } = applyClientReply(v1, signedReceipt.receiptMessage);
    expect(diff.viaSignedLink).toBe(true);
    expect(v2.version).toBe(2);
    expect(v2.gate.status).toBe('GO');
    expect(v2.gate.blockingCount).toBe(0);
  });

  it('Improvement 2: parses WhatsApp headers without false deadline dates, attaches message provenance, and flags Devanagari + multi-turn contradictions', () => {
    const rawThread = `[14/03/2026, 10:12 AM] अमन मिठाई: भाई मेरी दुकान के लिए थोड़ा मॉडर्न वेबसाइट जल्दी चाहिए। 5 पेज रखना और व्हाट्सएप बटन। बजट ₹40,000 है।
[14/03/2026, 10:14 AM] Me: Sure Aman, exact pages confirm kar dijiye?
[14/03/2026, 10:18 AM] अमन मिठाई: नहीं रुको, actually make it single landing page only. बजट ₹18,000 रहेगा।`;

    const parsedThread = parseChatThread(rawThread);
    expect(parsedThread.isMultiTurn).toBe(true);
    expect(parsedThread.format).toBe('whatsapp');
    expect(parsedThread.clientTurnCount).toBe(2);
    expect(parsedThread.freelancerTurnCount).toBe(1);

    const review = reviewBriefDeterministic(rawThread);
    expect(review.scan.hasDevanagari).toBe(true);
    // WhatsApp header timestamp 14/03/2026 must NOT be extracted as target launch date!
    expect(review.scan.detectedDates).not.toContain('14/03/2026');
    expect(review.gate.status).toBe('HOLD');

    // Both page count and budget contradictions must be flagged UNCLEAR with message provenance
    const contradictions = review.items.filter((i) => i.isContradiction);
    expect(contradictions.length).toBeGreaterThanOrEqual(2);
    for (const c of contradictions) {
      expect(c.provenance?.label).toMatch(/Msg #\d+/);
      expect(c.competingProvenance?.label).toMatch(/Msg #\d+/);
      expect(findExactReceiptSpan(c.quote, review.scan.maskedText)).not.toBeNull();
      expect(findExactReceiptSpan(c.competingQuote, review.scan.maskedText)).not.toBeNull();
    }
  });

  it('Improvement 2: exercises Hybrid LLM retry + circuit-breaker transitions (CLOSED -> OPEN -> HALF_OPEN -> CLOSED)', async () => {
    resetCircuitBreaker();
    let clock = 1_000_000;
    let fetchCalls = 0;

    // 1. Failing upstream (HTTP 502) should retry and trip circuit breaker to OPEN
    const failingFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: 'upstream 502' }), { status: 502 });
    };

    const fail1 = await tryHybridLlmExtraction('need website', 'website', false, {
      fetchImpl: failingFetch,
      nowFn: () => clock,
      maxRetries: 1,
      retryDelayMs: 0,
      failureThreshold: 2,
      cooldownMs: 10_000,
    });
    expect(fail1).toBeNull();
    expect(fetchCalls).toBe(2); // 1 initial + 1 retry
    expect(getCircuitBreakerSnapshot(clock).state).toBe('CLOSED');

    const fail2 = await tryHybridLlmExtraction('need website', 'website', false, {
      fetchImpl: failingFetch,
      nowFn: () => clock,
      maxRetries: 1,
      retryDelayMs: 0,
      failureThreshold: 2,
      cooldownMs: 10_000,
    });
    expect(fail2).toBeNull();
    expect(getCircuitBreakerSnapshot(clock).state).toBe('OPEN');

    // 2. While OPEN during cooldown, calls short-circuit immediately without hitting network!
    const callsBeforeShortCircuit = fetchCalls;
    const bypassed = await tryHybridLlmExtraction('need website', 'website', false, {
      fetchImpl: failingFetch,
      nowFn: () => clock + 3_000,
    });
    expect(bypassed).toBeNull();
    expect(fetchCalls).toBe(callsBeforeShortCircuit);

    // 3. After cooldown elapses, circuit moves to HALF_OPEN and recovers to CLOSED on valid response
    clock += 12_000;
    expect(getCircuitBreakerSnapshot(clock).state).toBe('HALF_OPEN');

    const healthyFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          provider: 'gemini',
          model: 'gemini-2.0-flash',
          items: [
            {
              label: 'CONFIRMED',
              category: 'deliverables',
              slotId: 'pages_scope',
              title: 'Pages',
              summary: 'Home and Contact pages.',
              quote: 'Home and Contact pages',
              blocking: false,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const recovered = await tryHybridLlmExtraction('Home and Contact pages', 'website', false, {
      fetchImpl: healthyFetch,
      nowFn: () => clock,
    });
    expect(recovered).not.toBeNull();
    expect(recovered!.items.length).toBe(1);
    expect(getCircuitBreakerSnapshot(clock).state).toBe('CLOSED');
    resetCircuitBreaker();
  });

  it('Improvement 3: compiles GO-gated Scope Freeze & SOW with receipt-backed table, Out-of-Scope guardrails, Markdown & XSS-safe PDF HTML', () => {
    // 1. Provisional HOLD brief isolates Missing/Unclear into Out-of-Scope guardrails
    const bakery = SAMPLE_PRESETS[0];
    const holdReview = reviewBriefDeterministic(bakery.text);
    const holdSow = compileScopeFreezeSow(holdReview, {
      clientName: 'Sweet Crumb <script>alert(1)</script>',
      freelancerName: 'Team BraKet Studio',
    });

    expect(holdSow.isGoLocked).toBe(false);
    expect(holdSow.confirmedRows.every((r) => r.verbatimReceipt.length > 0)).toBe(true);
    expect(holdSow.outOfScopeItems.some((g) => g.kind === 'MISSING')).toBe(true);
    expect(holdSow.outOfScopeItems.some((g) => g.kind === 'UNCLEAR')).toBe(true);

    // XSS safety check on printable PDF HTML
    const holdHtml = exportSowAsPrintableHtml(holdSow);
    expect(holdHtml).not.toContain('<script>alert(1)</script>');
    expect(holdHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    // 2. Collapse via Reply Loop -> GO-Locked Scope Freeze SOW
    const { updatedReview: goReview } = applyClientReply(holdReview, bakery.sampleReply);
    expect(goReview.gate.status).toBe('GO');

    const goSow = compileScopeFreezeSow(goReview, {
      clientName: 'Sweet Crumb Bakery',
      freelancerName: 'Team BraKet Studio',
    });
    expect(goSow.isGoLocked).toBe(true);
    expect(goSow.confirmedRows.length).toBeGreaterThanOrEqual(7);
    expect(goSow.confirmedRows.some((r) => r.versionTag.includes('v2'))).toBe(true);

    const sowMd = exportSowAsMarkdown(goSow);
    expect(sowMd).toContain('GO-LOCKED SCOPE FREEZE');
    expect(sowMd).toContain('## 1. Confirmed Deliverables & Constraints');
    expect(sowMd).toContain('## 2. Out of Scope / Not Yet Agreed');
    expect(sowMd).toContain('## 3. Revision Limit, Timeline & Sign-Off Clauses');
  });

  it('exports compiled Markdown brief and WhatsApp/Email/Markdown Collapse Question Packs with embedded Client Link', () => {
    const hinglish = SAMPLE_PRESETS[1];
    const review = reviewBriefDeterministic(hinglish.text);
    const md = exportBriefAsMarkdown(review);
    expect(md).toContain('To be confirmed');
    expect(md).toContain('Readiness Gate');

    const link = buildClientAnswerLink(review, { origin: 'https://unfog.xyz' });
    const wa = formatQuestionPack(
      review.questions,
      'whatsapp',
      'hinglish',
      review.title,
      link?.fullUrl
    );
    expect(wa).toContain('A)');
    expect(wa).toContain('B)');
    expect(wa).toContain('C)');
    expect(wa).toContain('https://unfog.xyz/reply#ufq1.');

    const email = formatQuestionPack(review.questions, 'email', 'en', review.title, link?.fullUrl);
    expect(email).toContain('Subject:');
    expect(email).toContain('https://unfog.xyz/reply#ufq1.');
  });

  it('preserves checklist state across Reply Loop upgrades, supports Drafts JSON import, and handles 503 keyless mode cleanly', async () => {
    // 1. Checklist checked state + custom chk-user-* items survive v1 -> v2 reply collapse
    const base = reviewBriefDeterministic(SAMPLE_PRESETS[0].text);
    const firstId = base.brief.checklist[0].id;
    const customizedChecklist = [
      ...base.brief.checklist.map((c) => (c.id === firstId ? { ...c, checked: true } : c)),
      {
        id: 'chk-user-custom1',
        label: 'CONFIRMED' as const,
        category: 'deliverables' as const,
        text: 'Send Figma design preview link',
        quote: null,
        checked: true,
        blocking: false,
      },
    ];
    const withChecklist = {
      ...base,
      brief: { ...base.brief, checklist: customizedChecklist },
    };

    const { updatedReview } = applyClientReply(withChecklist, SAMPLE_PRESETS[0].sampleReply);
    expect(updatedReview.version).toBe(2);
    // Applying the exact same reply a second time is strictly idempotent (stays Brief v2, no duplicate items)
    const secondPass = applyClientReply(updatedReview, SAMPLE_PRESETS[0].sampleReply);
    expect(secondPass.updatedReview.version).toBe(2);
    expect(secondPass.updatedReview.items.length).toBe(updatedReview.items.length);
    expect(updatedReview.brief.checklist.some((c) => c.id === 'chk-user-custom1' && c.checked)).toBe(
      true
    );
    expect(
      mergeChecklistState(customizedChecklist, updatedReview.brief.checklist).find(
        (c) => c.id === firstId
      )?.checked
    ).toBe(true);

    // 2. Signed ufr1 receipt carries PII-masked context for stateless cross-device reconstruction
    const link = buildClientAnswerLink(base, { origin: 'https://www.hadamard.xyz' });
    expect(link).not.toBeNull();
    const decoded = decodeClientAnswerLink(link!.fullUrl);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      const signed = buildSignedClientReplyReceipt(
        decoded.payload,
        decoded.payload.questions.map((q) => ({
          number: q.number,
          itemId: q.itemId,
          slotId: q.slotId,
          category: q.category,
          choice: 'A',
          chosenLabel: q.options[0],
        })),
        { origin: 'https://www.hadamard.xyz' }
      );
      const verified = verifySignedClientReplyReceipt(signed.token);
      expect(verified.ok).toBe(true);
      if (verified.ok) {
        expect(verified.payload.maskedContext).toBeTruthy();
      }
    }

    // 3. Drafts JSON import validates schema and merges cleanly
    const imported = importDraftsFromJson(JSON.stringify([updatedReview]));
    expect(imported.importedCount).toBe(1);
    expect(imported.drafts.some((d) => d.id === updatedReview.id)).toBe(true);

    // 4. 503 keyless mode does not mark circuit breaker as OPEN fault, and sessionAi headers override it
    resetCircuitBreaker();
    let calls = 0;
    const keylessFetch: typeof fetch = async (_url, init) => {
      calls += 1;
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      if (hdrs['x-unfog-api-key']) {
        return new Response(
          JSON.stringify({
            provider: 'gemini',
            model: 'gemini-2.0-flash',
            items: [
              {
                label: 'CONFIRMED',
                category: 'deliverables',
                slotId: 'pages_scope',
                title: 'Pages',
                summary: 'Home page confirmed.',
                quote: 'Home',
                blocking: false,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: 'no key' }), { status: 503 });
    };

    const noKeyRes = await tryHybridLlmExtraction('Home', 'website', false, {
      fetchImpl: keylessFetch,
      sessionAi: null,
    });
    expect(noKeyRes).toBeNull();
    expect(getCircuitBreakerSnapshot().state).toBe('CLOSED');
    expect(getCircuitBreakerSnapshot().serverKeylessMode).toBe(true);

    // Cached keyless mode skips redundant network fetch when no session key is provided
    await tryHybridLlmExtraction('Home', 'website', false, {
      fetchImpl: keylessFetch,
      sessionAi: null,
    });
    expect(calls).toBe(1);

    // Providing a session key bypasses keyless cache and succeeds
    const withKeyRes = await tryHybridLlmExtraction('Home', 'website', false, {
      fetchImpl: keylessFetch,
      sessionAi: { provider: 'gemini', apiKey: 'test-session-key' },
    });
    expect(withKeyRes).not.toBeNull();
    expect(withKeyRes?.items.length).toBe(1);
    resetCircuitBreaker();
  });
});
