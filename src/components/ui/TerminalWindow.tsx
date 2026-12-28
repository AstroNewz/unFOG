import type { ReactNode } from 'react';

export type WindowTone =
  | 'white'
  | 'cream'
  | 'terminal'
  | 'glass'
  | 'yellow'
  | 'pink'
  | 'blue'
  | 'green'
  | 'orange'
  | 'violet';

interface TerminalWindowProps {
  title: string;
  tone?: WindowTone;
  rightSlot?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  shadow?: 'sm' | 'md' | 'lg';
}

const TONE_BG: Record<WindowTone, string> = {
  white: 'brutal-glass-ivory glass-sheen text-[#0B0B0B]',
  cream: 'brutal-glass-ivory glass-sheen text-[#0B0B0B]',
  terminal: 'glass-3 glass-sheen text-[#ECECEF]',
  glass: 'glass-2 glass-sheen text-[#FFFFFF]',
  yellow: 'brutal-glass-ivory glass-sheen text-[#0B0B0B]',
  pink: 'brutal-glass-rose glass-sheen text-[#0B0B0B]',
  blue: 'brutal-glass-ivory glass-sheen text-[#0B0B0B]',
  green: 'brutal-glass-olive glass-sheen text-[#F5F7F2]',
  orange: 'brutal-glass-warm glass-sheen text-[#0B0B0B]',
  violet: 'brutal-glass-rose glass-sheen text-[#0B0B0B]',
};

const SHADOW_CLASS = {
  sm: 'brutal-shadow-sm',
  md: 'brutal-shadow',
  lg: 'brutal-shadow-lg',
};

export function TerminalWindow({
  title,
  tone = 'white',
  rightSlot,
  children,
  className = '',
  bodyClassName = 'p-6',
  shadow = 'md',
}: TerminalWindowProps) {
  return (
    <div
      className={`rounded-[10px] ${SHADOW_CLASS[shadow]} overflow-hidden flex flex-col ${TONE_BG[tone]} ${className}`}
    >
      {/* Brutalist Solid Terminal Titlebar Sitting Atop Frosted Glass Body */}
      <div className="relative z-10 bg-[#141418]/92 text-[#ECECEF] px-4 h-10 border-b-2 border-[#0B0B0B] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E45865]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#F2C94C]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#38D97A]" />
          </div>
          <span className="font-mono type-caption text-[#ECECEF] truncate normal-case tracking-tight">
            {title}
          </span>
        </div>
        {rightSlot ? <div className="shrink-0">{rightSlot}</div> : null}
      </div>

      {/* Frosted Glass Window Content */}
      <div className={`relative z-10 flex-1 ${bodyClassName}`}>{children}</div>
    </div>
  );
}
