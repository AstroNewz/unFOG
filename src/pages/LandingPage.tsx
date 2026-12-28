import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  CloudOff,
  Database,
  FlaskConical,
  Sparkles,
  Zap,
} from 'lucide-react';
import { AmbientLight } from '@/components/ui/AmbientLight';
import { UnfogLogo } from '@/components/ui/UnfogLogo';

export function LandingPage() {
  return (
    <section className="full-bleed flex-1 flex flex-col justify-between bg-[#0E0E10] min-h-[calc(100vh-96px)]">
      {/* 4. FULL-BLEED CINEMATIC HERO BACKDROP + DRIFT + DIRECTIONAL SCRIM + 8PT MICRO-GRID */}
      <div
        className="hero-bleed-bg pointer-events-none select-none"
        style={{ backgroundImage: 'url(/hero-backdrop.jpg)' }}
        aria-hidden="true"
      />
      <div className="hero-bleed-scrim" aria-hidden="true" />
      <div className="absolute inset-0 grid-8-canvas pointer-events-none" aria-hidden="true" />

      {/* 6. VOLUMETRIC AMBIENT LIGHT ORBS */}
      <AmbientLight intensity="hero" />

      {/* 8-POINT GRID HERO FRAME (max-w-1440, 16px/32px gutters, 16px/24px vertical rhythm) */}
      <div className="relative z-10 max-w-[1440px] w-full mx-auto gutter-8 pt-4 pb-4 flex-1 flex flex-col justify-between gap-4">
        {/* MAIN HERO STAGE WITH 4 VIEWFINDER CORNER BRACKETS */}
        <div className="relative flex-1 flex items-center px-2 sm:px-6 py-2">
          <div
            className="pointer-events-none hidden sm:block absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-[#ECECEC]/85"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none hidden sm:block absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-[#FFD400]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none hidden sm:block absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-[#ECECEC]/85"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none hidden sm:block absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-[#ECECEC]/85"
            aria-hidden="true"
          />

          {/* 12-COL 8PT GRID: Focal Copy Left (6 cols) + Multi-Layered Glass Live Terminal Right (6 cols) */}
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* LEFT COLUMN — STRICT 4-TIER VISUAL HIERARCHY & MODULAR TYPE SCALE */}
            <div className="lg:col-span-6 flex flex-col items-start">
              {/* Tier 0: Eyebrow + Caption */}
              <div className="glass-1 glass-sheen rounded-[6px] px-3 py-1.5 mb-4 inline-flex flex-wrap items-center gap-2">
                <span className="eyebrow font-bold">FIG. 01 // BRIEF-READY</span>
                <span className="ink-3">·</span>
                <span className="font-mono type-caption normal-case ink-2">
                  Deterministic Receipt Verifier
                </span>
              </div>

              {/* Tier 1: Focal Hero Wordmark */}
              <div>
                <h1 className="sr-only">UnFOG — From Fuzzy Requests to Confirmed Briefs.</h1>
                <UnfogLogo size="hero" />
              </div>

              {/* Tier 1 Accent Sub-Headline Banner — 8pt padding */}
              <div className="mt-2">
                <div className="inline-block -rotate-[1.5deg] bg-[#FFD400] px-6 py-2 border-2 border-[#0B0B0B] shadow-[8px_8px_0_#0B0B0B] glow-accent">
                  <p className="font-banner italic font-black uppercase text-[1.15rem] sm:text-[1.45rem] xl:text-[1.5625rem] leading-8 tracking-[-0.015em] text-[#0B0B0B]">
                    FROM FUZZY REQUESTS
                    <br />
                    TO CONFIRMED BRIEFS.
                  </p>
                </div>
              </div>

              {/* Tier 2: Lead Body Copy on Modular Type Scale (16px / 24px line-height) */}
              <p className="font-sans type-body ink-2 max-w-[512px] mt-6 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                A project-brief reviewer that parses messy WhatsApp/email threads, quotes the client
                verbatim across English, Hinglish &amp; हिंदी, catches contradictions, shares a
                1-tap client link, and freezes a signable SOW while keeping every unknown marked{' '}
                <span className="inline-block font-sans font-bold type-small bg-[#FFD400] text-[#0B0B0B] px-2 leading-6 rounded-[3px] whitespace-nowrap">
                  &ldquo;To be confirmed&rdquo;
                </span>
                .
              </p>

              {/* Tier 1 Primary CTA (Luminous Accent) vs Tier 2 Secondary CTA (Layered Glass) — 48px (6 * 8pt) height */}
              <div className="flex flex-wrap items-center gap-4 mt-6">
                <Link
                  to="/app"
                  className="inline-flex items-center justify-center gap-3 bg-[#FFD400] hover:bg-[#FFE033] text-[#0B0B0B] font-sans font-extrabold type-body uppercase tracking-[0.02em] px-6 h-12 rounded-[6px] border-2 border-[#0B0B0B] shadow-[6px_6px_0_#0B0B0B] glow-accent brutal-press-sm"
                >
                  <span>OPEN REVIEW STUDIO</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </Link>

                <Link
                  to="/benchmarks"
                  className="inline-flex items-center justify-center gap-2.5 glass-2 glass-sheen hover:bg-white/15 ink-1 font-sans font-bold type-body uppercase tracking-[0.02em] px-6 h-12 rounded-[6px] brutal-press-sm"
                >
                  <FlaskConical className="w-4 h-4 stroke-[2.3] text-[#FFD400]" />
                  <span>RUN 50-TEST BENCH</span>
                </Link>
              </div>
            </div>

            {/* RIGHT COLUMN — 3-LAYERED FROSTED GLASS LIVE TERMINAL */}
            <div className="lg:col-span-6">
              {/* Outer Layer 1: Translucent Glass Halo Frame (8px bezel) */}
              <div className="glass-1 glass-sheen rounded-[16px] p-2">
                {/* Middle Layer 2/3: Deep Frosted Glass Terminal Window */}
                <div className="glass-3 glass-sheen rounded-[12px] border border-[#ECE7DC]/35 shadow-[12px_12px_0_rgba(11,11,11,0.9)] overflow-hidden">
                  {/* Terminal Titlebar — 48px (6 * 8pt) */}
                  <div className="bg-[#121215]/80 px-6 h-12 border-b border-white/12 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="flex items-center gap-2 shrink-0" aria-hidden="true">
                        <span className="w-3 h-3 rounded-full bg-[#E45865]" />
                        <span className="w-3 h-3 rounded-full bg-[#F2C94C]" />
                        <span className="w-3 h-3 rounded-full bg-[#38D97A]" />
                      </div>
                      <span className="font-mono type-small ink-1 truncate">
                        braket@unfog:~ review
                      </span>
                    </div>

                    <span className="font-mono type-caption font-bold px-3 py-1 rounded-[4px] bg-[#28C76F] text-[#0B0B0B] glow-go shrink-0">
                      VERIFIED LIVE
                    </span>
                  </div>

                  {/* Terminal Body — 24px (3 * 8pt) padding & 16px (2 * 8pt) vertical stack */}
                  <div className="p-6 font-mono type-small ink-1 space-y-4">
                    {/* Inner Layer: Recessed Glass Code Pane */}
                    <div className="glass-1 rounded-[8px] p-4 space-y-2">
                      <div className="text-[#4AE38C] font-semibold type-caption normal-case">
                        &gt; cat request.txt
                      </div>
                      <p className="ink-1 type-small pl-0.5">
                        &ldquo;need a modern website for my bakery ASAP. Home, Menu,
                        <br className="hidden sm:inline" /> Contact pages. I&rsquo;ll send the
                        photos.&rdquo;
                      </p>
                    </div>

                    {/* Command 2 */}
                    <div className="space-y-2 pt-1">
                      <div className="text-[#4AE38C] font-semibold type-caption normal-case">
                        &gt; unfog review --verify-receipt
                      </div>

                      <div className="space-y-2 text-[13px] leading-6">
                        <div className="grid grid-cols-[96px_24px_1fr] gap-2 items-baseline">
                          <span className="font-bold text-[#4AE38C]">CONFIRMED</span>
                          <span className="font-bold ink-1">3</span>
                          <span className="ink-2 truncate">
                            &ldquo;website for my bakery&rdquo;, &ldquo;Home, Menu, Contact&rdquo;
                          </span>
                        </div>

                        <div className="grid grid-cols-[96px_24px_1fr] gap-2 items-baseline">
                          <span className="font-bold text-[#FFD400]">UNCLEAR</span>
                          <span className="font-bold ink-1">2</span>
                          <span className="ink-2 truncate">
                            &ldquo;modern&rdquo;, &ldquo;ASAP&rdquo;
                          </span>
                        </div>

                        <div className="grid grid-cols-[96px_24px_1fr] gap-2 items-baseline">
                          <span className="font-bold text-[#EC6B88]">MISSING</span>
                          <span className="font-bold ink-1">7</span>
                          <span className="ink-3 truncate">
                            &ldquo;interactive&rdquo;, &ldquo;copywriting&rdquo;, &ldquo;visual&rdquo;,
                            ...
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Bottom Gate Pill with Reactive Ambient Spill + Open in Studio Button */}
                    <div className="pt-4 border-t border-white/12 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-2 bg-[#EC6B88] text-[#0B0B0B] border-2 border-[#0B0B0B] rounded-[6px] px-4 h-10 font-mono type-caption font-bold glow-hold">
                          <CheckCircle2 className="w-4 h-4 stroke-[2.2] shrink-0" />
                          GATE: HOLD (6 BLOCKING)
                        </span>
                        <span
                          className="inline-block w-2.5 h-6 bg-[#4CE88A] shadow-[0_0_12px_rgba(76,232,138,0.75)] animate-terminal-blink"
                          aria-hidden="true"
                        />
                      </div>

                      <Link
                        to="/app?preset=bakery-classic"
                        className="inline-flex items-center gap-2 bg-[#FFD400] hover:bg-[#FFE033] text-[#0B0B0B] font-sans font-bold type-small px-5 h-10 rounded-[6px] border-2 border-[#0B0B0B] shadow-[4px_4px_0_#000000] transition-colors"
                      >
                        <span>Open in Studio</span>
                        <ArrowRight className="w-4 h-4 stroke-[2.3]" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM FROSTED LAYERED-GLASS SIGNATURE DOCK — Snapped to 8pt Grid */}
        <div className="mx-2 sm:mx-6 glass-2 glass-sheen rounded-[10px] p-1.5">
          <div className="bg-[#F2ECE1]/95 text-[#0B0B0B] border-2 border-[#0B0B0B] rounded-[6px] px-6 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <span className="inline-flex items-baseline gap-2 font-banner italic font-black text-[1.2rem] sm:text-[1.35rem] tracking-[0.02em] leading-8 text-[#0B0B0B]">
                <span>TEAM</span>
                <span className="inline-flex items-baseline">
                  <span className="not-italic inline-block -skew-x-[10deg] font-mono font-extrabold pr-[1px]">
                    ⟨
                  </span>
                  <span>Bra|Ket</span>
                  <span className="not-italic inline-block -skew-x-[10deg] font-mono font-extrabold pl-[1px]">
                    ⟩
                  </span>
                </span>
              </span>

              <span className="hidden lg:inline-block w-[1.5px] h-6 bg-[#0B0B0B]/35" aria-hidden="true" />

              <span className="inline-flex items-center gap-2 font-mono type-caption normal-case font-bold bg-[#FFD400] text-[#0B0B0B] border-[1.5px] border-[#0B0B0B] rounded-[6px] px-4 h-8">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>messy request | clear brief</span>
              </span>

              <span className="hidden lg:inline-block w-[1.5px] h-6 bg-[#0B0B0B]/35" aria-hidden="true" />

              <span className="inline-flex items-center gap-2 font-cinema font-bold text-[15px] uppercase tracking-[0.04em] text-[#0B0B0B]">
                <Zap className="w-4 h-4 stroke-[2.2]" />
                <span>PII MASKED</span>
              </span>

              <span className="hidden sm:inline-block w-[1.5px] h-6 bg-[#0B0B0B]/25" aria-hidden="true" />

              <span className="inline-flex items-center gap-2 font-cinema font-bold text-[15px] uppercase tracking-[0.04em] text-[#0B0B0B]">
                <Database className="w-4 h-4 stroke-[2.2]" />
                <span>ZERO DB</span>
              </span>

              <span className="hidden sm:inline-block w-[1.5px] h-6 bg-[#0B0B0B]/25" aria-hidden="true" />

              <span className="inline-flex items-center gap-2 font-cinema font-bold text-[15px] uppercase tracking-[0.04em] text-[#0B0B0B]">
                <CloudOff className="w-4 h-4 stroke-[2.2]" />
                <span>OFFLINE READY</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
