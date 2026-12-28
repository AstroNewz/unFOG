import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowRight, Menu, ShieldCheck, X } from 'lucide-react';
import { loadDrafts } from '@/engine/storage';
import { AmbientLight } from '@/components/ui/AmbientLight';
import { ScrollProgressBar } from '@/components/ui/ScrollProgressBar';
import { UnfogLogo } from '@/components/ui/UnfogLogo';

const NAV_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/app', label: 'Review Studio' },
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/benchmarks', label: '50-Test Bench' },
  { to: '/drafts', label: 'Drafts' },
  { to: '/about', label: 'About' },
];

export function Layout({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [draftCount, setDraftCount] = useState(0);
  const location = useLocation();
  const isHome = location.pathname === '/';

  useEffect(() => {
    setMobileOpen(false);
    setDraftCount(loadDrafts().length);
  }, [location.pathname]);

  useEffect(() => {
    const sync = () => setDraftCount(loadDrafts().length);
    window.addEventListener('unfog-drafts-updated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('unfog-drafts-updated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return (
    <div
      className={`relative min-h-screen flex flex-col bg-[#0E0E10] text-[#FFFFFF] ${
        isHome ? 'lg:h-screen lg:overflow-hidden' : ''
      }`}
    >
      {/* SINGLE PIXEL-LOCKED FULL-BLEED BACKDROP FOR ALL PAGES (ZERO ZOOM, ZERO SHIFT) */}
      <div className="unfog-fixed-backdrop" aria-hidden="true" />
      <div className="unfog-fixed-scrim" aria-hidden="true" />
      <AmbientLight />

      {!isHome ? <ScrollProgressBar /> : null}

      {/* TOP STATUS BAR — 32px (4 * 8pt) Frosted Glass-Brutalist Bar */}
      <div className="relative z-40 glass-2 glass-bar border-x-0 border-t-0 border-b-2 border-[#0B0B0B] h-8 gutter-8 flex items-center shrink-0">
        <div className="max-w-[1440px] w-full mx-auto flex items-center justify-between gap-2 font-mono type-caption">
          <div className="flex items-center gap-2">
            <span
              className="inline-block w-2.5 h-2.5 rounded-[2px] bg-[#2ECC71] border border-[#0B0B0B] shadow-[0_0_10px_rgba(46,204,113,0.75)]"
              aria-hidden="true"
            />
            <span className="font-semibold ink-1">TEAM ⟨Bra|Ket⟩</span>
            <span className="ink-3">// NO RECEIPT, NO FACT.</span>
          </div>
          <div className="hidden sm:flex items-center gap-2 ink-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[#FFD400]" />
            <span>PII MASKED</span>
            <span className="ink-3">·</span>
            <span>ZERO ACCOUNTS</span>
            <span className="ink-3">·</span>
            <span>OFFLINE READY</span>
          </div>
        </div>
      </div>

      {/* MAIN NAVIGATION — 64px (8 * 8pt) Glass-Brutalist Sticky Header */}
      <header className="sticky top-0 z-40 glass-3 border-x-0 border-t-0 border-b-2 border-[#0B0B0B] shrink-0">
        <div className="max-w-[1440px] mx-auto gutter-8 h-16 flex items-center justify-between gap-4">
          {/* Left: UnFOG Logo + Glass-Brutal Pill Badge */}
          <Link
            to="/"
            className="flex items-center gap-4 shrink-0 py-1 group"
            aria-label="UnFOG Home"
          >
            <UnfogLogo size="sm" />
            <span className="hidden sm:inline-flex items-center h-6 font-mono type-caption glass-1 rounded-full px-3 ink-1 group-hover:border-[#FFD400] group-hover:text-[#FFD400] transition-colors">
              v1.3
            </span>
          </Link>

          {/* Center Navigation Links — Bold Comic-Brutalist Menu Pills */}
          <nav className="hidden lg:flex items-center gap-2 xl:gap-2.5" aria-label="Primary Navigation">
            {NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `comic-menu-pill text-[13px] xl:text-[13.5px] px-3.5 h-9 rounded-[6px] inline-flex items-center gap-2 ${
                    isActive
                      ? 'bg-[#FFD400] text-[#0B0B0B] border-[2.5px] border-[#0B0B0B] shadow-[3.5px_3.5px_0_#0B0B0B] -rotate-[1deg]'
                      : 'ink-1 comic-ink-light hover:text-[#FFD400] hover:bg-white/10 border-2 border-transparent'
                  }`
                }
              >
                {item.label}
                {item.to === '/drafts' && draftCount > 0 ? (
                  <span className="inline-flex items-center justify-center min-w-[19px] h-[19px] px-1 font-comic text-[10px] rounded-[4px] bg-[#FFD400] text-[#0B0B0B] border-[1.5px] border-[#0B0B0B] shadow-none">
                    {draftCount}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </nav>

          {/* Right CTA: Bold Comic Action Button */}
          <div className="flex items-center gap-2">
            <Link
              to="/app"
              className="hidden sm:inline-flex items-center gap-2 comic-btn text-[13px] glass-1 text-[#FFD400] comic-ink-light hover:bg-[#FFD400] hover:text-[#0B0B0B] hover:[text-shadow:none] px-4.5 h-10 border-[#FFD400] hover:border-[#0B0B0B] rounded-[7px]"
            >
              REVIEW BRIEF
              <ArrowRight className="w-4 h-4 stroke-[2.6]" />
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              className="lg:hidden w-10 h-10 inline-flex items-center justify-center comic-btn glass-2 text-[#FFD400] border-[#FFD400] rounded-[6px] cursor-pointer"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="w-5 h-5 stroke-[2.6]" /> : <Menu className="w-5 h-5 stroke-[2.6]" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen ? (
          <div className="lg:hidden border-t-2 border-[#0B0B0B] glass-3 gutter-8 py-4">
            <nav className="flex flex-col gap-2.5" aria-label="Mobile Navigation">
              {NAV_LINKS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `comic-menu-pill text-[14px] px-4 h-12 rounded-[7px] border-[2.5px] flex items-center justify-between ${
                      isActive
                        ? 'bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] shadow-[4px_4px_0_#0B0B0B]'
                        : 'glass-1 ink-1 comic-ink-light border-white/25'
                    }`
                  }
                >
                  <span>{item.label}</span>
                  {item.to === '/drafts' && draftCount > 0 ? (
                    <span className="bg-[#0B0B0B] text-[#FFD400] font-comic px-2 py-0.5 text-xs rounded-[4px] border border-[#FFD400]">
                      {draftCount}
                    </span>
                  ) : null}
                </NavLink>
              ))}
              <Link
                to="/app"
                className="mt-1.5 comic-btn text-[14px] px-4 h-12 bg-[#FFD400] text-[#0B0B0B] border-[#0B0B0B] rounded-[7px] flex items-center justify-center gap-2 glow-accent"
              >
                OPEN REVIEW STUDIO
                <ArrowRight className="w-4 h-4 stroke-[2.6]" />
              </Link>
            </nav>
          </div>
        ) : null}
      </header>

      {/* Main Content (Sits cleanly above the unified fixed backdrop) */}
      <main className="relative z-10 flex-1 flex flex-col min-h-0">{children}</main>

      {/* Slim Glass-Brutalist Footer on Secondary Pages */}
      {!isHome ? (
        <footer className="relative z-10 glass-3 border-x-0 border-b-0 border-t-2 border-[#0B0B0B] ink-2 shrink-0">
          <div className="max-w-[1440px] mx-auto gutter-8 py-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-mono type-caption normal-case">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-comic uppercase tracking-wider ink-1">UnFOG</span>
              <span>·</span>
              <span>Team ⟨Bra|Ket⟩ (Ishan Narayan Shukla + Sanu Mishra)</span>
              <span className="hidden md:inline">·</span>
              <span className="hidden md:inline font-comic uppercase tracking-wider ink-accent">
                NO RECEIPT, NO FACT.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4 font-comic text-[11.5px] uppercase tracking-[0.04em]">
              {NAV_LINKS.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="ink-1 comic-ink-light hover:text-[#FFD400] transition-colors"
                >
                  {item.label}
                </Link>
              ))}
              <a
                href="https://github.com/Sanumishra05/unFOG"
                target="_blank"
                rel="noreferrer"
                className="ink-accent comic-ink-light hover:underline"
              >
                GitHub ↗
              </a>
            </div>
          </div>
        </footer>
      ) : null}
    </div>
  );
}
