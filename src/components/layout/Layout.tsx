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
      className={`min-h-screen flex flex-col bg-[#0E0E10] text-[#FFFFFF] ${
        isHome ? 'lg:h-screen lg:overflow-hidden' : ''
      }`}
    >
      {!isHome ? <ScrollProgressBar /> : null}

      {/* TOP STATUS BAR — Snapped to 32px (4 * 8pt) + Layered Glass Tier 2 */}
      <div className="relative z-40 glass-2 border-x-0 border-t-0 border-b border-white/12 h-8 gutter-8 flex items-center shrink-0">
        <div className="max-w-[1440px] w-full mx-auto flex items-center justify-between gap-2 font-mono type-caption">
          <div className="flex items-center gap-2">
            <span
              className="inline-block w-2.5 h-2.5 rounded-[2px] bg-[#2ECC71] shadow-[0_0_10px_rgba(46,204,113,0.75)]"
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

      {/* MAIN NAVIGATION — Snapped to 64px (8 * 8pt) + Layered Glass Tier 3 */}
      <header className="sticky top-0 z-40 glass-3 border-x-0 border-t-0 border-b border-white/15 shrink-0">
        <div className="max-w-[1440px] mx-auto gutter-8 h-16 flex items-center justify-between gap-4">
          {/* Left: UnFOG Logo + Frosted Glass Pill Version Badge */}
          <Link
            to="/"
            className="flex items-center gap-4 shrink-0 py-1 group"
            aria-label="UnFOG Home"
          >
            <UnfogLogo size="sm" />
            <span className="hidden sm:inline-flex items-center h-6 font-mono type-caption glass-1 rounded-full px-3 ink-2 group-hover:border-[#FFD400] group-hover:text-[#FFD400] transition-colors">
              v1.3
            </span>
          </Link>

          {/* Center Navigation Links — 8pt spacing rhythm */}
          <nav className="hidden lg:flex items-center gap-2 xl:gap-4" aria-label="Primary Navigation">
            {NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `font-cinema font-bold text-[15.5px] uppercase tracking-[0.04em] px-4 h-9 rounded-[6px] transition-all inline-flex items-center gap-2 ${
                    isActive
                      ? 'bg-[#FFD400] text-[#0B0B0B] shadow-[0_0_20px_rgba(255,212,0,0.28)]'
                      : 'ink-2 hover:text-[#FFD400] hover:bg-white/5'
                  }`
                }
              >
                {item.label}
                {item.to === '/drafts' && draftCount > 0 ? (
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 font-mono text-[10px] rounded-[3px] bg-[#FFD400] text-[#0B0B0B]">
                    {draftCount}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </nav>

          {/* Right CTA: 40px (5 * 8pt) height with Ambient Accent Spill on Hover */}
          <div className="flex items-center gap-2">
            <Link
              to="/app"
              className="hidden sm:inline-flex items-center gap-2 font-cinema font-bold text-[15px] uppercase tracking-[0.06em] glass-1 text-[#FFD400] hover:bg-[#FFD400] hover:text-[#0B0B0B] px-5 h-10 border border-[#FFD400]/80 rounded-[6px] transition-all hover:shadow-[0_0_24px_rgba(255,212,0,0.35)]"
            >
              REVIEW BRIEF
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              className="lg:hidden w-10 h-10 inline-flex items-center justify-center glass-2 text-[#FFD400] border border-[#FFD400]/70 rounded-[6px] cursor-pointer"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer — Frosted Glass Tier 3 on 8pt Grid */}
        {mobileOpen ? (
          <div className="lg:hidden border-t border-white/15 glass-3 gutter-8 py-4">
            <nav className="flex flex-col gap-2" aria-label="Mobile Navigation">
              {NAV_LINKS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `font-mono type-small font-bold uppercase tracking-wider px-4 h-12 rounded-[6px] border flex items-center justify-between ${
                      isActive
                        ? 'bg-[#FFD400] text-[#0B0B0B] border-[#FFD400]'
                        : 'glass-1 ink-1 border-white/15'
                    }`
                  }
                >
                  <span>{item.label}</span>
                  {item.to === '/drafts' && draftCount > 0 ? (
                    <span className="bg-[#0B0B0B] text-[#FFD400] px-2 py-0.5 text-xs rounded-[3px]">
                      {draftCount}
                    </span>
                  ) : null}
                </NavLink>
              ))}
              <Link
                to="/app"
                className="mt-2 font-mono type-small font-bold uppercase tracking-wider px-4 h-12 bg-[#FFD400] text-[#0B0B0B] rounded-[6px] flex items-center justify-center gap-2 glow-accent"
              >
                OPEN REVIEW STUDIO
                <ArrowRight className="w-4 h-4" />
              </Link>
            </nav>
          </div>
        ) : null}
      </header>

      {/* Persistent Backdrop + Ambient Volumetric Light Underneath All Route Transitions */}
      <div
        className="fixed inset-0 top-24 bg-cover bg-center bg-no-repeat pointer-events-none select-none z-0"
        style={{ backgroundImage: 'url(/hero-backdrop.jpg)' }}
        aria-hidden="true"
      />
      <div className="fixed inset-0 top-24 pointer-events-none select-none z-0">
        <AmbientLight intensity={isHome ? 'hero' : 'workbench'} />
      </div>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex flex-col min-h-0">{children}</main>

      {/* Slim Frosted Glass Footer on Secondary Pages — Snapped to 8pt Grid */}
      {!isHome ? (
        <footer className="relative z-10 glass-3 border-x-0 border-b-0 border-t border-white/15 ink-3 shrink-0">
          <div className="max-w-[1440px] mx-auto gutter-8 py-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-mono type-caption normal-case">
            <div className="flex flex-wrap items-center gap-2">
              <span className="ink-1 font-bold">UnFOG</span>
              <span>·</span>
              <span className="ink-2">Team ⟨Bra|Ket⟩ (Ishan Narayan Shukla + Sanu Mishra)</span>
              <span className="hidden md:inline">·</span>
              <span className="hidden md:inline ink-accent font-bold">NO RECEIPT, NO FACT.</span>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              {NAV_LINKS.map((item) => (
                <Link key={item.to} to={item.to} className="ink-2 hover:text-[#FFD400] transition-colors">
                  {item.label}
                </Link>
              ))}
              <a
                href="https://github.com/Sanumishra05/unFOG"
                target="_blank"
                rel="noreferrer"
                className="ink-accent font-bold hover:underline"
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
