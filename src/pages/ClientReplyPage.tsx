import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  IndianRupee,
  Languages,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  buildSignedClientReplyReceipt,
  decodeClientAnswerLink,
  type ClientQuestionAnswer,
} from '@/engine/shareLink';
import { CATEGORY_META } from '@/engine/types';
import { BrutalButton } from '@/components/ui/BrutalButton';

const OPTION_KEYS = ['A', 'B', 'C'] as const;

export function ClientReplyPage() {
  const location = useLocation();
  const [hashStr, setHashStr] = useState(() =>
    typeof window !== 'undefined' ? location.hash || window.location.hash : ''
  );
  const [tone, setTone] = useState<'en' | 'hinglish'>('en');
  const [selections, setSelections] = useState<Record<number, 'A' | 'B' | 'C'>>({});
  const [exactValues, setExactValues] = useState<Record<number, string>>({});
  const [clientNote, setClientNote] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setHashStr(location.hash || (typeof window !== 'undefined' ? window.location.hash : ''));
  }, [location.hash]);

  useEffect(() => {
    const onHash = () => setHashStr(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const decoded = useMemo(() => decodeClientAnswerLink(hashStr), [hashStr]);

  useEffect(() => {
    if (decoded.ok) {
      setTone(decoded.payload.tone);
    }
  }, [decoded]);

  const answeredList = useMemo<ClientQuestionAnswer[]>(() => {
    if (!decoded.ok) return [];
    const list: ClientQuestionAnswer[] = [];
    for (const q of decoded.payload.questions) {
      const choice = selections[q.number];
      const customVal = (exactValues[q.number] ?? '').trim();
      if (!choice && !customVal) continue;

      const effectiveChoice: 'A' | 'B' | 'C' = choice ?? 'C';
      const optIdx = effectiveChoice === 'A' ? 0 : effectiveChoice === 'B' ? 1 : 2;
      list.push({
        number: q.number,
        itemId: q.itemId,
        slotId: q.slotId,
        category: q.category,
        choice: effectiveChoice,
        chosenLabel: q.options[optIdx],
        exactValue: customVal || undefined,
      });
    }
    return list;
  }, [decoded, selections, exactValues]);

  const generatedReceipt = useMemo(() => {
    if (!decoded.ok || answeredList.length === 0) return null;
    return buildSignedClientReplyReceipt(decoded.payload, answeredList, {
      clientNote,
    });
  }, [decoded, answeredList, clientNote]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2200);
    } catch {
      // Fallback noop
    }
  };

  if (!decoded.ok) {
    return (
      <section className="relative flex-1 min-h-[calc(100vh-96px)] flex items-center justify-center px-4 py-10">
        <div className="relative z-10 max-w-xl w-full brutal-glass-rose glass-sheen rounded-[12px] overflow-hidden">
          <div className="bg-[#161619] text-[#ECECEF] px-5 py-3 border-b-2 border-[#0B0B0B] flex items-center justify-between font-mono text-xs">
            <span>~/client_answer_link.verify</span>
            <span className="bg-[#EC5B82] text-[#0B0B0B] font-bold px-2 py-0.5 rounded-[3px]">
              INVALID OR MISSING HASH
            </span>
          </div>
          <div className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 shrink-0 text-[#0B0B0B] mt-0.5" />
              <div className="space-y-1.5">
                <h1 className="font-display font-extrabold text-2xl">
                  Stateless Client Answer Link could not be verified
                </h1>
                <p className="font-mono text-xs text-[#18181B] leading-relaxed">{decoded.error}</p>
                <p className="font-sans text-sm text-[#27272A]">
                  UnFOG stores zero data on any server — all questions live inside the integrity-signed
                  URL hash (<code className="font-mono font-bold">/reply#ufq1...</code>). Ask your
                  freelancer/studio to re-send the full link, or generate one in Review Studio.
                </p>
              </div>
            </div>
            <div className="pt-2 flex flex-wrap gap-3">
              <Link to="/app">
                <BrutalButton variant="yellow" size="md">
                  Open Review Studio
                  <ArrowRight className="w-4 h-4" />
                </BrutalButton>
              </Link>
              <Link to="/">
                <BrutalButton variant="white" size="md">
                  Back Home
                </BrutalButton>
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const { payload, signature } = decoded;
  const totalCount = payload.questions.length;
  const answeredCount = answeredList.length;
  const allBlockingAnswered = payload.questions
    .filter((q) => q.blocking)
    .every((q) => Boolean(selections[q.number] || (exactValues[q.number] ?? '').trim()));

  return (
    <section className="relative flex-1 min-h-[calc(100vh-96px)] overflow-x-hidden">
      <div className="relative z-10 max-w-3xl mx-auto gutter-8 py-6 sm:py-8 space-y-6">
        {/* TOP HEADER CARD — Frosted Ivory Glass-Brutalist */}
        <div className="brutal-glass-ivory glass-sheen rounded-[12px] overflow-hidden">
          <div className="bg-[#161619] text-[#ECECEF] px-4 py-2.5 border-b-2 border-[#0B0B0B] flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
            <div className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-[#3CD07A]" />
              <span>stateless_client_form · sig:{signature.slice(0, 8)} verified</span>
            </div>
            <span className="bg-[#3CD07A] text-[#0B0B0B] font-bold px-2.5 py-0.5 rounded-[3px]">
              ZERO LOGIN · ZERO SERVER DB
            </span>
          </div>

          <div className="p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="inline-block font-mono text-[11px] font-bold uppercase bg-[#FFD400] text-[#0B0B0B] px-2.5 py-0.5 rounded-[3px] border border-[#0B0B0B]">
                  QUICK SCOPE CONFIRMATION (v{payload.briefVersion} &rarr; v{payload.briefVersion + 1})
                </span>
                <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#0B0B0B] mt-2">
                  {payload.title}
                </h1>
              </div>

              {/* Language Toggle */}
              <div className="flex items-center gap-1.5 bg-[#161619] p-1 rounded-[6px] border border-[#0B0B0B]">
                <Languages className="w-4 h-4 text-[#FFD400] ml-1.5" />
                <button
                  type="button"
                  onClick={() => setTone('en')}
                  className={`font-mono text-xs font-bold px-2.5 py-1 rounded-[4px] cursor-pointer ${
                    tone === 'en' ? 'bg-[#FFD400] text-[#0B0B0B]' : 'text-[#ECECEF]'
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setTone('hinglish')}
                  className={`font-mono text-xs font-bold px-2.5 py-1 rounded-[4px] cursor-pointer ${
                    tone === 'hinglish' ? 'bg-[#3CD07A] text-[#0B0B0B]' : 'text-[#ECECEF]'
                  }`}
                >
                  Hinglish / हिंदी
                </button>
              </div>
            </div>

            {payload.maskedContext ? (
              <div className="bg-[#FFFFFF] border-2 border-[#0B0B0B] rounded-[6px] p-3 font-mono text-xs text-[#27272A]">
                <span className="font-bold text-[#0B0B0B]">PII-Masked Context: </span>
                &ldquo;{payload.maskedContext}
                {payload.maskedContext.length >= 218 ? '...' : ''}&rdquo;
              </div>
            ) : null}

            {/* Progress Strip + 1-Tap Demo Quick-Fill */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs font-bold">
                <span>
                  {answeredCount} of {totalCount} confirmed
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {answeredCount < totalCount ? (
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<number, 'A' | 'B' | 'C'> = {};
                        for (const q of payload.questions) {
                          next[q.number] = selections[q.number] ?? 'A';
                        }
                        setSelections(next);
                      }}
                      className="inline-flex items-center gap-1 bg-[#FFD400] hover:bg-[#FFE033] text-[#0B0B0B] px-2.5 py-0.5 rounded-[4px] border border-[#0B0B0B] cursor-pointer text-[11px]"
                    >
                      <Sparkles className="w-3 h-3" />
                      Quick-Fill All (Option A)
                    </button>
                  ) : null}
                  <span className={allBlockingAnswered ? 'text-[#15803D]' : 'text-[#B91C1C]'}>
                    {allBlockingAnswered
                      ? 'ALL BLOCKING ITEMS ANSWERED ✓'
                      : 'TAP A / B / C BELOW TO UNLOCK KICKOFF'}
                  </span>
                </div>
              </div>
              <div className="h-3 bg-[#161619] rounded-full border border-[#0B0B0B] overflow-hidden p-[2px]">
                <div
                  className="h-full bg-[#3CD07A] rounded-full transition-all duration-200"
                  style={{ width: `${Math.round((answeredCount / Math.max(totalCount, 1)) * 100)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* INTERACTIVE MOBILE-FIRST A / B / C QUESTION CARDS */}
        <div className="space-y-4">
          {payload.questions.map((q) => {
            const selectedKey = selections[q.number];
            const exactVal = exactValues[q.number] ?? '';
            const isAnswered = Boolean(selectedKey || exactVal.trim());

            return (
              <div
                key={`${q.number}-${q.itemId}`}
                className={`glass-3 glass-sheen text-[#F5F7F0] border-[2px] rounded-[12px] p-4 sm:p-6 space-y-4 transition-all ${
                  isAnswered
                    ? 'border-[#3CD07A] glow-go'
                    : 'border-[#ECE7DC]/45 shadow-[6px_6px_0_#0B0B0B]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold bg-[#FFD400] text-[#0B0B0B] px-2 py-0.5 rounded-[4px] border border-[#0B0B0B]">
                      Q{q.number}
                    </span>
                    <span className="font-mono text-[10.5px] font-bold uppercase bg-[#0E0E10] text-[#ECECEF] px-2 py-0.5 rounded-[4px] border border-[#34343C]">
                      {CATEGORY_META[q.category].shortLabel}
                    </span>
                    {q.blocking ? (
                      <span className="font-mono text-[10.5px] font-bold uppercase bg-[#EC5B82] text-[#0B0B0B] px-2 py-0.5 rounded-[4px]">
                        REQUIRED TO START
                      </span>
                    ) : null}
                    {q.isContradiction ? (
                      <span className="font-mono text-[10.5px] font-bold uppercase bg-[#FFD400] text-[#0B0B0B] px-2 py-0.5 rounded-[4px]">
                        RESOLVE CONFLICT
                      </span>
                    ) : null}
                  </div>
                  {isAnswered ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#3CD07A]">
                      <CheckCircle2 className="w-4 h-4" /> Answered
                    </span>
                  ) : null}
                </div>

                <h2 className="font-display font-bold text-base sm:text-lg leading-snug text-[#FFFFFF]">
                  {tone === 'hinglish' ? q.promptHinglish : q.promptEn}
                </h2>

                {/* Tap-Friendly A / B / C Buttons */}
                <div className="grid grid-cols-1 gap-2">
                  {OPTION_KEYS.map((optKey, idx) => {
                    const isPicked = selectedKey === optKey;
                    return (
                      <button
                        key={optKey}
                        type="button"
                        onClick={() =>
                          setSelections((prev) => ({
                            ...prev,
                            [q.number]: optKey,
                          }))
                        }
                        className={`w-full text-left p-3.5 rounded-[8px] border-2 flex items-start gap-3 cursor-pointer transition-all ${
                          isPicked
                            ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] shadow-[3px_3px_0_#000000] font-bold'
                            : 'bg-[#0E0E10] hover:bg-[#222228] text-[#F5F7F0] border-[#34343C]'
                        }`}
                      >
                        <span
                          className={`inline-flex items-center justify-center w-7 h-7 rounded-[5px] font-mono text-xs font-extrabold shrink-0 border ${
                            isPicked
                              ? 'bg-[#0B0B0B] text-[#FFD400] border-[#0B0B0B]'
                              : 'bg-[#222228] text-[#FFD400] border-[#3F3F46]'
                          }`}
                        >
                          {optKey}
                        </span>
                        <span className="text-sm leading-snug pt-0.5">{q.options[idx]}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Dedicated Exact Date / Exact Budget / Custom Detail Input */}
                {q.inputHint === 'date' ? (
                  <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2 bg-[#0E0E10] p-3 rounded-[6px] border border-[#34343C]">
                    <label
                      htmlFor={`exact-date-${q.number}`}
                      className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#FFD400] shrink-0"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      Exact Launch Date (optional):
                    </label>
                    <input
                      id={`exact-date-${q.number}`}
                      type="date"
                      value={exactVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setExactValues((prev) => ({ ...prev, [q.number]: val }));
                        if (val && !selections[q.number]) {
                          setSelections((prev) => ({ ...prev, [q.number]: 'C' }));
                        }
                      }}
                      className="flex-1 bg-[#18181D] text-[#FFFFFF] border border-[#4A4A55] rounded-[4px] px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                ) : q.inputHint === 'budget' ? (
                  <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2 bg-[#0E0E10] p-3 rounded-[6px] border border-[#34343C]">
                    <label
                      htmlFor={`exact-budget-${q.number}`}
                      className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#FFD400] shrink-0"
                    >
                      <IndianRupee className="w-3.5 h-3.5" />
                      Exact Budget &amp; Revisions:
                    </label>
                    <input
                      id={`exact-budget-${q.number}`}
                      type="text"
                      value={exactVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setExactValues((prev) => ({ ...prev, [q.number]: val }));
                        if (val.trim() && !selections[q.number]) {
                          setSelections((prev) => ({ ...prev, [q.number]: 'C' }));
                        }
                      }}
                      placeholder="e.g. ₹25,000 with 2 revisions (or $1,200)"
                      className="flex-1 bg-[#18181D] text-[#FFFFFF] border border-[#4A4A55] rounded-[4px] px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                ) : selectedKey === 'C' ? (
                  <div className="pt-1">
                    <input
                      type="text"
                      value={exactVal}
                      onChange={(e) =>
                        setExactValues((prev) => ({ ...prev, [q.number]: e.target.value }))
                      }
                      placeholder="Type exact pages, link, or custom detail..."
                      className="w-full bg-[#0E0E10] text-[#FFFFFF] border border-[#FFD400] rounded-[6px] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Optional Extra Note */}
        <div className="glass-3 glass-sheen text-[#FFFFFF] rounded-[10px] p-4 space-y-2">
          <label htmlFor="client-extra-note" className="font-mono text-xs font-bold text-[#FFD400] block">
            Optional Additional Note (PII auto-masked locally in your browser)
          </label>
          <input
            id="client-extra-note"
            type="text"
            value={clientNote}
            onChange={(e) => setClientNote(e.target.value)}
            placeholder="Any final note, domain name, or reference URL..."
            className="w-full bg-[#0E0E10] text-[#FFFFFF] border border-[#34343C] rounded-[6px] px-3.5 py-2 font-mono text-xs"
          />
        </div>

        {/* GENERATED SIGNED REPLY RECEIPT & 1-CLICK COLLAPSE PANEL */}
        <div className="brutal-glass-ivory glass-sheen rounded-[12px] overflow-hidden">
          <div className="bg-[#161619] text-[#ECECEF] px-4 py-2.5 border-b-2 border-[#0B0B0B] flex items-center justify-between font-mono text-xs">
            <span>~/signed_reply_receipt.ufr1</span>
            <span className="inline-flex items-center gap-1 text-[#3CD07A] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              DETERMINISTIC 1-CLICK COLLAPSE
            </span>
          </div>

          <div className="p-5 sm:p-6 space-y-4">
            {!generatedReceipt ? (
              <p className="font-mono text-xs text-[#3F3F46]">
                Tap at least one A / B / C choice above to generate your signed reply receipt &amp;
                1-click collapse link.
              </p>
            ) : (
              <>
                <div className="bg-[#121214] text-[#ECECEF] rounded-[6px] border-2 border-[#0B0B0B] p-3.5 font-mono text-xs whitespace-pre-wrap break-all max-h-52 overflow-y-auto">
                  {generatedReceipt.receiptMessage}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <BrutalButton
                    variant="yellow"
                    size="md"
                    onClick={() => handleCopy(generatedReceipt.receiptMessage, 'receipt')}
                  >
                    {copiedKey === 'receipt' ? (
                      <Check className="w-4 h-4" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    {copiedKey === 'receipt'
                      ? 'Copied Signed Receipt!'
                      : 'Copy Signed Reply Receipt'}
                  </BrutalButton>

                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(generatedReceipt.receiptMessage)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 bg-[#3CD07A] hover:brightness-105 text-[#0B0B0B] font-mono text-xs font-bold uppercase px-4 py-2.5 border-2 border-[#0B0B0B] shadow-[4px_4px_0_#000000] brutal-press-sm"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send via WhatsApp
                  </a>

                  <BrutalButton
                    variant="white"
                    size="md"
                    onClick={() => handleCopy(generatedReceipt.studioCollapseUrl, 'collapse-url')}
                  >
                    {copiedKey === 'collapse-url' ? (
                      <Check className="w-4 h-4" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    {copiedKey === 'collapse-url'
                      ? 'Copied 1-Click Link!'
                      : 'Copy 1-Click Collapse Link'}
                  </BrutalButton>

                  <Link
                    to={generatedReceipt.studioCollapsePath}
                    className="inline-flex items-center gap-2 bg-[#161619] hover:bg-[#27272A] text-[#FFD400] font-mono text-xs font-bold uppercase px-4 py-2.5 border-2 border-[#0B0B0B] shadow-[4px_4px_0_#000000] brutal-press-sm"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    1-Click Collapse in Studio &rarr;
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
