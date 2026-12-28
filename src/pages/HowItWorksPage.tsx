import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ChevronDown, Search, ShieldAlert, XCircle } from 'lucide-react';
import { VAGUE_LEXICON } from '@/engine/lexicon';
import { detectVagueOnlyQuote, findExactReceiptSpan } from '@/engine/verifier';
import { LabelBadge } from '@/components/ui/Badges';
import { BrutalButton } from '@/components/ui/BrutalButton';

type SandboxPresetKey = 'honest' | 'foggy' | 'fabricated' | 'hinglish' | 'devanagari';

const SANDBOX_PRESETS: Record<
  SandboxPresetKey,
  {
    label: string;
    source: string;
    quote: string;
    claim: 'CONFIRMED' | 'UNCLEAR';
  }
> = {
  honest: {
    label: 'Honest Quote',
    source:
      "need a modern website for my bakery ASAP. Home, Menu, Contact pages. I'll send the photos.",
    quote: 'Home, Menu, Contact pages',
    claim: 'CONFIRMED',
  },
  foggy: {
    label: 'Foggy Quote',
    source:
      "need a modern website for my bakery ASAP. Home, Menu, Contact pages. I'll send the photos.",
    quote: 'ASAP',
    claim: 'CONFIRMED',
  },
  fabricated: {
    label: 'Fabricated Quote',
    source:
      "need a modern website for my bakery ASAP. Home, Menu, Contact pages. I'll send the photos.",
    quote: 'budget is Rs 50,000 with Stripe',
    claim: 'CONFIRMED',
  },
  hinglish: {
    label: 'Hinglish Mix',
    source:
      'bhai ek thoda modern website bana do coaching centre ke liye, jaldi chahiye. Home, Courses, Contact pages.',
    quote: 'thoda modern',
    claim: 'CONFIRMED',
  },
  devanagari: {
    label: 'Devanagari हिंदी',
    source:
      'मेरी बेकरी के लिए एक थोड़ा मॉडर्न वेबसाइट जल्दी चाहिए। होम, मेनू और संपर्क पेज रखना।',
    quote: 'जल्दी चाहिए',
    claim: 'CONFIRMED',
  },
};

export function HowItWorksPage() {
  const verdictRef = useRef<HTMLDivElement | null>(null);

  const [activePreset, setActivePreset] = useState<SandboxPresetKey>('honest');
  const [sandboxSource, setSandboxSource] = useState(SANDBOX_PRESETS.honest.source);
  const [sandboxQuote, setSandboxQuote] = useState(SANDBOX_PRESETS.honest.quote);
  const [sandboxClaim, setSandboxClaim] = useState<'CONFIRMED' | 'UNCLEAR'>('CONFIRMED');

  const [lexSearch, setLexSearch] = useState('');
  const [lexLang, setLexLang] = useState<'all' | 'en' | 'hinglish' | 'hindi'>('all');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const FAQS = [
    {
      q: 'How does UnFOG guarantee 0 unsupported "Confirmed" items?',
      a: 'Every item labeled CONFIRMED or UNCLEAR — whether suggested by an LLM or our rules engine — must pass through findExactReceiptSpan() in src/engine/verifier.ts. If the quoted phrase is not found verbatim in the client request after whitespace and case normalization, plain code automatically demotes it to MISSING.',
    },
    {
      q: 'Does UnFOG require an API key or user account to work?',
      a: 'No. UnFOG ships with a fast, offline-ready deterministic English + Hinglish Rules Engine so you can paste and review briefs immediately without signing up or configuring keys. If LLM_API_KEY is set on Vercel, /api/extract adds hosted LLM suggestions while the Receipt Verifier remains the final arbiter.',
    },
    {
      q: 'Are client emails, phone numbers, or UPI IDs ever sent to an external AI?',
      a: 'No. Stage 1 (SCAN) runs strictly inside your browser and replaces emails, phone numbers, and UPI IDs with placeholders like [EMAIL_1], [PHONE_1], and [UPI_1] before any network call is ever attempted. Server-side storage is zero.',
    },
    {
      q: 'How does the Reply Loop (v1 -> v2) work?',
      a: 'Send the generated A / B / C Collapse Question Pack to your client on WhatsApp or email. When they reply (e.g. "1A, 2B, budget is Rs 18,000"), paste their message into the Reply Loop tab. UnFOG collapses matching Missing/Unclear items into Confirmed with their reply phrase stored as the verified receipt, compiles Brief v2, and updates the Go/Hold gate.',
    },
  ];

  const handleSelectPreset = (key: SandboxPresetKey) => {
    const p = SANDBOX_PRESETS[key];
    setActivePreset(key);
    setSandboxSource(p.source);
    setSandboxQuote(p.quote);
    setSandboxClaim(p.claim);
  };

  const sandboxResult = useMemo(() => {
    const span = findExactReceiptSpan(sandboxQuote, sandboxSource);
    if (!span) {
      return {
        finalLabel: 'MISSING' as const,
        verified: false,
        demoted: true,
        reason:
          'Quote does NOT exist verbatim in source request after whitespace/case normalization -> DEMOTED to MISSING (NO RECEIPT, NO FACT).',
        span: null,
        matchedSlice: null,
      };
    }

    const matchedSlice = sandboxSource.slice(span.start, span.end);
    if (sandboxClaim === 'CONFIRMED') {
      const vagueHit = detectVagueOnlyQuote(matchedSlice);
      if (vagueHit) {
        return {
          finalLabel: 'UNCLEAR' as const,
          verified: true,
          demoted: true,
          reason: `Receipt exists at chars ${span.start}–${span.end}, but contains foggy phrasing ("${vagueHit}") -> DEMOTED from CONFIRMED to UNCLEAR.`,
          span,
          matchedSlice,
        };
      }
    }

    return {
      finalLabel: sandboxClaim,
      verified: true,
      demoted: false,
      reason: `Exact verbatim receipt verified at chars ${span.start}–${span.end}. Safe to include in compiled brief.`,
      span,
      matchedSlice,
    };
  }, [sandboxSource, sandboxQuote, sandboxClaim]);

  const filteredLexicon = useMemo(() => {
    const q = lexSearch.trim().toLowerCase();
    return VAGUE_LEXICON.filter((entry) => {
      if (lexLang !== 'all' && entry.lang !== lexLang) return false;
      if (!q) return true;
      return (
        entry.term.toLowerCase().includes(q) ||
        entry.whyFoggy.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
      );
    });
  }, [lexSearch, lexLang]);

  const pipelineCards = [
    {
      title: '~/1_scan.sh',
      bg: 'brutal-glass-ivory glass-sheen',
      heading: '1. SCAN',
      body: 'Runs 100% locally in your browser, masks PII, and spots foggy, vague, or ambiguous statements.',
    },
    {
      title: '~/2_extract.sh',
      bg: 'brutal-glass-warm glass-sheen',
      heading: '2. EXTRACT',
      body: 'Pulls key requirements (what, where, when, how), normalizes them, and structures the request.',
    },
    {
      title: '~/3_verify.sh',
      bg: 'brutal-glass-rose glass-sheen',
      heading: '3. VERIFY',
      body: 'Performs deterministic receipt checks, flags missing information, and marks vague terms UNCLEAR.',
    },
    {
      title: '~/4_compile.sh',
      bg: 'brutal-glass-ivory glass-sheen',
      heading: '4. COMPILE',
      body: 'Builds a clean, actionable brief, generates A/B/C clarifying questions, and prepares the next steps.',
    },
  ];

  return (
    <section className="relative flex-1 min-h-[calc(100vh-96px)] overflow-x-hidden">
      {/* MAIN POSTER CONTAINER — 8-Point Grid Over Unified Locked Backdrop */}
      <div className="relative z-10 max-w-[1440px] mx-auto gutter-8 pb-12 space-y-10">
        {/* ABOVE-THE-FOLD 100VH STAGE */}
        <div className="relative lg:min-h-[calc(100vh-96px)] px-2 sm:px-4 pt-4 pb-4 flex flex-col justify-between gap-4">
          {/* Top-Left Yellow Corner Bracket */}
          <div
            className="pointer-events-none hidden sm:block absolute top-1 left-0 w-6 h-6 border-t-2 border-l-2 border-[#FFD400]"
            aria-hidden="true"
          />
          {/* Top-Right Black Corner Bracket (Over Yellow Diagonal Beam) */}
          <div
            className="pointer-events-none hidden sm:block absolute top-1 right-0 w-6 h-6 border-t-2 border-r-2 border-[#0B0B0B]"
            aria-hidden="true"
          />

          {/* HEADER BLOCK — Visual Hierarchy & Type Scale */}
          <div className="space-y-3">
            <div className="glass-2 glass-sheen rounded-[6px] px-3.5 py-1.5 inline-flex flex-wrap items-center gap-2">
              <span className="eyebrow font-bold">FIG. 03 // HOW IT WORKS</span>
              <span className="ink-3">·</span>
              <span className="font-mono type-caption normal-case ink-1">
                Pipeline &amp; Receipt Verifier Sandbox
              </span>
            </div>

            <h1 className="flex flex-wrap items-center gap-3.5 sm:gap-4 pt-0.5 select-none">
              <span
                className="font-un inline-block -skew-x-[10deg] text-[2.5rem] sm:text-[3.5rem] lg:text-[4.1rem] leading-[0.92] tracking-[0.01em] text-[#FFFFFF]"
                style={{
                  WebkitTextStroke: '1.8px #0B0B0B',
                  paintOrder: 'stroke fill',
                  textShadow: '5px 5px 0px #0B0B0B',
                }}
              >
                TECH PLAN AND THE HARD
              </span>
              <span className="inline-block -skew-x-[10deg] bg-[#FFD400] px-4 sm:px-5 py-1 shadow-[6px_6px_0_#0B0B0B] border-[1.5px] border-[#0B0B0B]">
                <span className="inline-block skew-x-[10deg] font-sans italic font-medium text-[1.95rem] sm:text-[2.65rem] lg:text-[3.05rem] leading-none tracking-[-0.02em] text-[#0B0B0B]">
                  part
                </span>
              </span>
            </h1>

            <p className="font-mono text-[12.5px] sm:text-[13.5px] text-[#ECECF0] leading-[1.55] max-w-[680px] drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]">
              UnFOG turns a messy request into a verified, build-ready brief through a 4-stage
              deterministic pipeline and a live Receipt Verifier Sandbox.
            </p>
          </div>

          {/* 4-STAGE PIPELINE CARDS WITH ARROWS BETWEEN THEM */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] gap-3 items-center">
            {pipelineCards.map((card, idx) => (
              <div key={card.title} className="contents">
                <div
                  className={`${card.bg} rounded-[10px] overflow-hidden h-full flex flex-col`}
                >
                  <div className="bg-[#161619] px-4 py-2 border-b-2 border-[#0B0B0B] flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#EC6B88]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#F5C400]" />
                    <span className="w-2.5 h-2.5 rounded-full bg-[#38D97A]" />
                    <span className="font-mono text-xs text-[#ECECEF] ml-2">{card.title}</span>
                  </div>
                  <div className="p-4 sm:p-5 space-y-2 flex-1">
                    <h2 className="font-banner italic font-black text-[1.28rem] uppercase tracking-[-0.01em] text-[#0B0B0B]">
                      {card.heading}
                    </h2>
                    <p className="font-mono text-[12px] leading-[1.5] text-[#18181B]">
                      {card.body}
                    </p>
                  </div>
                </div>

                {idx < pipelineCards.length - 1 ? (
                  <div
                    className="hidden lg:flex items-center justify-center px-0.5 text-[#FFFFFF] drop-shadow-[0_2px_3px_rgba(0,0,0,0.9)]"
                    aria-hidden="true"
                  >
                    <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          {/* BOTTOM TWO-COLUMN ROW: braket@unfog:~ insight.md + ~/receipt_verifier_sandbox.ts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* LEFT: braket@unfog:~ insight.md — Layered Glass Tier 3 */}
            <div className="lg:col-span-5 glass-3 glass-sheen text-[#FFFFFF] border-[2px] border-[#ECE7DC]/45 rounded-[12px] shadow-[8px_8px_0_#0B0B0B] overflow-hidden flex flex-col">
              <div className="bg-[#121215]/85 px-4 h-10 border-b border-white/12 flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#EC6B88]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#F5C400]" />
                <span className="w-2.5 h-2.5 rounded-full bg-[#38D97A]" />
                <span className="font-mono text-xs text-[#ECECEF] ml-2">
                  braket@unfog:~ insight.md
                </span>
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between gap-3.5">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-cinema font-extrabold text-[1.55rem] uppercase tracking-[0.02em] leading-none text-[#FFFFFF]">
                      THE HARDEST PART
                    </h2>
                    <span
                      className="inline-block w-14 h-5 rounded-[2px] border border-[#0B0B0B]"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(-55deg, #0B0B0B, #0B0B0B 6px, #FFD400 6px, #FFD400 12px)',
                      }}
                      aria-hidden="true"
                    />
                  </div>

                  <p className="font-mono text-[12.5px] text-[#E4E4E7] leading-[1.55]">
                    Not the code, not the model, but turning an open-ended, human request into
                    something verifiable, complete, and build-ready.
                  </p>
                </div>

                <div className="border border-[#FFD400]/75 bg-[#0F0F12] rounded-[4px] px-3.5 py-2.5 font-mono text-[12px] text-[#FFD400] overflow-x-auto">
                  <code>for (const item of clientRequest) &#123; &nbsp;verify(item); &#125;</code>
                </div>
              </div>
            </div>

            {/* RIGHT: ~/receipt_verifier_sandbox.ts — Frosted Ivory Glass-Brutalist Sandbox */}
            <div className="lg:col-span-7 brutal-glass-ivory glass-sheen rounded-[12px] overflow-hidden flex flex-col">
              <div className="bg-[#161619] px-4 py-2.5 border-b-2 border-[#0B0B0B] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#EC6B88]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F5C400]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#38D97A]" />
                  <span className="font-mono text-xs text-[#ECECEF] ml-2 truncate">
                    ~/receipt_verifier_sandbox.ts &mdash; Interactive Sandbox
                  </span>
                </div>
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <h2 className="font-banner italic font-black text-[1.28rem] sm:text-[1.4rem] uppercase tracking-[-0.01em] text-[#0B0B0B]">
                    INTERACTIVE RECEIPT VERIFIER SANDBOX
                  </h2>

                  {/* 4 Preset Buttons: Honest Quote | Foggy Quote | Fabricated Quote | Hinglish Mix */}
                  <div className="flex flex-wrap items-center gap-2">
                    {(Object.keys(SANDBOX_PRESETS) as SandboxPresetKey[]).map((key) => {
                      const isActive = activePreset === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleSelectPreset(key)}
                          className={`comic-menu-pill text-[11px] px-3 py-1.5 rounded-[5px] border-2 border-[#0B0B0B] cursor-pointer ${
                            isActive
                              ? 'bg-[#FFD400] text-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B]'
                              : 'bg-[#FFFFFF] hover:bg-[#FFD400]/30 text-[#0B0B0B] shadow-[1.5px_1.5px_0_#0B0B0B]'
                          }`}
                        >
                          {SANDBOX_PRESETS[key].label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 1. CLIENT REQUEST + CANDIDATE QUOTE + INSTANT LIVE VERDICT */}
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="sb-source"
                      className="font-cinema font-bold text-[12.5px] uppercase tracking-[0.05em] text-[#0B0B0B] block mb-1"
                    >
                      1. CLIENT REQUEST
                    </label>
                    <textarea
                      id="sb-source"
                      rows={2}
                      value={sandboxSource}
                      onChange={(e) => setSandboxSource(e.target.value)}
                      className="w-full p-2.5 bg-[#FFFFFF] text-[#0B0B0B] rounded-[5px] border-[1.5px] border-[#0B0B0B] font-mono text-xs leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-[#FFD400]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-7">
                      <label
                        htmlFor="sb-quote-top"
                        className="font-cinema font-bold text-[12px] uppercase tracking-[0.05em] text-[#0B0B0B] block mb-0.5"
                      >
                        2. CANDIDATE QUOTE
                      </label>
                      <input
                        id="sb-quote-top"
                        type="text"
                        value={sandboxQuote}
                        onChange={(e) => setSandboxQuote(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-[#FFFFFF] text-[#0B0B0B] rounded-[5px] border-[1.5px] border-[#0B0B0B] font-mono text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label
                        htmlFor="sb-claim-top"
                        className="font-cinema font-bold text-[12px] uppercase tracking-[0.05em] text-[#0B0B0B] block mb-0.5"
                      >
                        3. CLAIMED
                      </label>
                      <select
                        id="sb-claim-top"
                        value={sandboxClaim}
                        onChange={(e) => setSandboxClaim(e.target.value as 'CONFIRMED' | 'UNCLEAR')}
                        className="w-full px-2 py-1.5 bg-[#FFFFFF] text-[#0B0B0B] rounded-[5px] border-[1.5px] border-[#0B0B0B] font-mono text-xs font-bold"
                      >
                        <option value="CONFIRMED">CONFIRMED</option>
                        <option value="UNCLEAR">UNCLEAR</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="button"
                        onClick={() =>
                          verdictRef.current?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'nearest',
                          })
                        }
                        className="w-full inline-flex items-center justify-center gap-1 bg-[#FFD400] hover:bg-[#FFE033] text-[#0B0B0B] comic-btn text-[12px] px-2.5 py-1.5 rounded-[6px] border-[#0B0B0B] cursor-pointer"
                      >
                        <span>AUDIT</span>
                        <span>&darr;</span>
                      </button>
                    </div>
                  </div>

                  {/* Instant Above-the-Fold Verdict Strip */}
                  <div
                    className={`rounded-[6px] border-[1.5px] border-[#0B0B0B] px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] ${
                      sandboxResult.demoted
                        ? sandboxResult.finalLabel === 'MISSING'
                          ? 'bg-[#F7D1D5] text-[#0B0B0B]'
                          : 'bg-[#FFD400] text-[#0B0B0B]'
                        : 'bg-[#3CD07A] text-[#0B0B0B]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 font-bold">
                      <span>VERDICT:</span>
                      {sandboxClaim !== sandboxResult.finalLabel ? (
                        <>
                          <span className="line-through opacity-65">{sandboxClaim}</span>
                          <span>&rarr;</span>
                        </>
                      ) : null}
                      <LabelBadge label={sandboxResult.finalLabel} />
                      <span className="font-medium truncate max-w-[260px] sm:max-w-[330px]">
                        {sandboxResult.span
                          ? `chars [${sandboxResult.span.start}..${sandboxResult.span.end}]`
                          : 'NO RECEIPT -> DEMOTED'}
                      </span>
                    </div>
                    <Link
                      to={`/app?text=${encodeURIComponent(sandboxSource)}`}
                      className="inline-flex items-center gap-1 font-comic text-[11px] uppercase tracking-[0.03em] bg-[#FFFFFF] hover:bg-[#0B0B0B] hover:text-[#FFD400] text-[#0B0B0B] px-2.5 py-1 rounded-[5px] border-[1.5px] border-[#0B0B0B] shadow-[1.5px_1.5px_0_#0B0B0B] transition-colors"
                    >
                      <span>Open in Studio</span>
                      <ArrowRight className="w-3 h-3 stroke-[2.5]" />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* BELOW-THE-FOLD: LIVE SANDBOX VERDICT INSPECTOR + EN/HINGLISH LEXICON + FAQ */}
        <div ref={verdictRef} className="px-2 sm:px-5 space-y-10">
          {/* Live Sandbox Quote Claim & Verdict Card — Layered Glass + Reactive Glow */}
          <div
            className={`glass-3 glass-sheen text-[#FFFFFF] border-[2px] border-[#ECE7DC]/45 rounded-[12px] p-6 space-y-4 ${
              sandboxResult.demoted ? 'glow-hold' : 'glow-go'
            }`}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label
                  htmlFor="sb-quote"
                  className="font-mono text-[11px] font-bold uppercase text-[#FFD400] block mb-1"
                >
                  2. Candidate Quote Claimed by Model / Extractor
                </label>
                <input
                  id="sb-quote"
                  type="text"
                  value={sandboxQuote}
                  onChange={(e) => setSandboxQuote(e.target.value)}
                  className="w-full p-2.5 bg-[#0E0E10] text-[#FFFFFF] rounded-[5px] border border-[#383842] font-mono text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="sb-claim"
                  className="font-mono text-[11px] font-bold uppercase text-[#FFD400] block mb-1"
                >
                  3. Candidate Label
                </label>
                <select
                  id="sb-claim"
                  value={sandboxClaim}
                  onChange={(e) => setSandboxClaim(e.target.value as 'CONFIRMED' | 'UNCLEAR')}
                  className="w-full p-2.5 bg-[#0E0E10] text-[#FFFFFF] rounded-[5px] border border-[#383842] font-mono text-xs font-bold"
                >
                  <option value="CONFIRMED">CONFIRMED</option>
                  <option value="UNCLEAR">UNCLEAR</option>
                </select>
              </div>
            </div>

            <div
              className={`rounded-[6px] border-2 border-[#0B0B0B] p-4 space-y-1.5 ${
                sandboxResult.demoted
                  ? sandboxResult.finalLabel === 'MISSING'
                    ? 'bg-[#F7D1D5] text-[#0B0B0B]'
                    : 'bg-[#FFD400] text-[#0B0B0B]'
                  : 'bg-[#3CD07A] text-[#0B0B0B]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono text-xs font-bold">
                  {sandboxResult.demoted ? (
                    sandboxResult.finalLabel === 'MISSING' ? (
                      <XCircle className="w-4 h-4" />
                    ) : (
                      <ShieldAlert className="w-4 h-4" />
                    )
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>LIVE VERIFIER VERDICT:</span>
                  {sandboxClaim !== sandboxResult.finalLabel ? (
                    <>
                      <span className="line-through opacity-65">{sandboxClaim}</span>
                      <span>-&gt;</span>
                    </>
                  ) : null}
                  <LabelBadge label={sandboxResult.finalLabel} />
                </div>
                {sandboxResult.span ? (
                  <span className="font-mono text-[11px] bg-[#FFFFFF] text-[#0B0B0B] font-bold px-2 py-0.5 rounded-[3px] border border-[#0B0B0B]">
                    span: [{sandboxResult.span.start}..{sandboxResult.span.end}]
                  </span>
                ) : null}
              </div>
              <p className="font-mono text-xs font-medium leading-relaxed">
                {sandboxResult.reason}
              </p>
            </div>
          </div>

          {/* Searchable EN + Hinglish Vague-Word Lexicon Explorer */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <span className="inline-block font-mono text-xs font-bold uppercase bg-[#FFD400] text-[#0B0B0B] px-2.5 py-0.5 rounded-[3px] border border-[#0B0B0B]">
                  LEXICON // EN + HINGLISH + हिंदी
                </span>
                <h2 className="font-cinema font-extrabold uppercase text-3xl sm:text-4xl text-[#FFFFFF] mt-2">
                  English + Hinglish + Devanagari Lexicon ({VAGUE_LEXICON.length} rules)
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#52525B]" />
                  <input
                    type="search"
                    value={lexSearch}
                    onChange={(e) => setLexSearch(e.target.value)}
                    placeholder="Search e.g. jaldi, modern..."
                    className="pl-9 pr-3 py-2 bg-[#F3EDE2] text-[#0B0B0B] rounded-[5px] border-2 border-[#0B0B0B] font-mono text-xs w-56"
                  />
                </div>
                {(['all', 'en', 'hinglish', 'hindi'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLexLang(lang)}
                    className={`comic-menu-pill text-xs px-3.5 py-2 rounded-[6px] border-2 border-[#0B0B0B] cursor-pointer ${
                      lexLang === lang
                        ? 'bg-[#FFD400] text-[#0B0B0B] shadow-[3px_3px_0_#0B0B0B]'
                        : 'bg-[#161619] text-[#ECECEF] shadow-[2px_2px_0_#0B0B0B]'
                    }`}
                  >
                    {lang === 'hindi' ? 'हिंदी' : lang}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredLexicon.map((entry) => (
                <div
                  key={entry.term}
                  className="brutal-glass-ivory glass-sheen rounded-[10px] p-4 space-y-2.5 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-sm bg-[#FFD400] text-[#0B0B0B] px-2 py-0.5 rounded-[3px] border border-[#0B0B0B]">
                        &ldquo;{entry.term}&rdquo;
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-[3px] border border-[#0B0B0B] ${
                            entry.lang === 'hindi'
                              ? 'bg-[#F7C2CC] text-[#0B0B0B]'
                              : entry.lang === 'hinglish'
                                ? 'bg-[#3CD07A] text-[#0B0B0B]'
                                : 'bg-[#FFFFFF] text-[#0B0B0B]'
                          }`}
                        >
                          {entry.lang}
                        </span>
                        {entry.blocking ? (
                          <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-[3px] bg-[#F7D1D5] text-[#0B0B0B] border border-[#0B0B0B]">
                            BLOCKING
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <p className="text-xs text-[#27272A] leading-relaxed">{entry.whyFoggy}</p>
                  </div>
                  <div className="pt-2 border-t border-[#0B0B0B]/20 font-mono text-[11px] text-[#0B0B0B]">
                    <span className="font-bold">Collapse Q:</span> {entry.questionEn}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Interactive FAQ Accordion */}
          <div className="space-y-4">
            <div>
              <span className="inline-block font-mono text-xs font-bold uppercase bg-[#F7D1D5] text-[#0B0B0B] px-2.5 py-0.5 rounded-[3px] border border-[#0B0B0B]">
                FAQ // ARCHITECTURE &amp; PRIVACY
              </span>
              <h2 className="font-cinema font-extrabold uppercase text-3xl sm:text-4xl text-[#FFFFFF] mt-2">
                Frequently Asked Questions
              </h2>
            </div>

            <div className="space-y-3">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-[10px] glass-3 glass-sheen text-[#FFFFFF] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className={`w-full px-5 py-4 text-left flex items-center justify-between gap-4 font-comic text-sm sm:text-base tracking-[0.025em] cursor-pointer transition-colors ${
                        isOpen
                          ? 'bg-[#FFD400] text-[#0B0B0B] border-b-2 border-[#0B0B0B]'
                          : 'bg-[#161619] text-[#FFFFFF] comic-ink-light hover:bg-[#222227]'
                      }`}
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`w-5 h-5 shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen ? (
                      <div className="px-5 py-4 text-sm sm:text-base text-[#E4E4E7] leading-relaxed bg-[#161619]">
                        {item.a}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom CTA — Layered Glass */}
          <div className="flex flex-wrap justify-between items-center gap-4 rounded-[12px] border-2 border-[#ECE7DC]/45 glass-3 glass-sheen text-[#FFFFFF] p-6 glow-accent">
            <div>
              <h3 className="font-cinema font-extrabold uppercase text-3xl">
                Want to see this verified across 50 adversarial &amp; real requests?
              </h3>
              <p className="text-sm font-medium mt-1 text-[#D4D4DC]">
                Run our live 50-request Vitest benchmark corpus directly in your browser.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/benchmarks">
                <BrutalButton variant="yellow" size="md">
                  Open 50-Test Bench
                  <ArrowRight className="w-4 h-4" />
                </BrutalButton>
              </Link>
              <Link to="/app">
                <BrutalButton variant="white" size="md">
                  Open Review Studio
                </BrutalButton>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
