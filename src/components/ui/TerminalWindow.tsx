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
  white: 'bg-[#F5F7F2] text-[#1C1B16]',
  cream: 'bg-[#F3EDE2]/95 backdrop-blur-md text-[#1C1B16]',
  terminal: 'glass-3 glass-sheen text-[#ECECEF]',
  glass: 'glass-2 glass-sheen text-[#FFFFFF]',
  yellow: 'bg-[#E0E5DA] text-[#1C1B16]',
  pink: 'bg-[#F6C8CC] text-[#1C1B16]',
  blue: 'bg-[#E0E5DA] text-[#1C1B16]',
  green: 'bg-[#807245] text-[#F5F7F2]',
  orange: 'bg-[#AF8D84] text-[#1C1B16]',
  violet: 'bg-[#F6C8CC] text-[#1C1B16]',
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
      className={`brutal-border rounded-[8px] ${SHADOW_CLASS[shadow]} overflow-hidden flex flex-col ${TONE_BG[tone]} ${className}`}
    >
      {/* Terminal Chrome Bar — snapped to 40px (5 * 8pt) */}
      <div className="bg-[#121215]/90 backdrop-blur-md text-[#E0E5DA] px-4 h-10 border-b border-white/15 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E45865]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#F2C94C]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#38D97A]" />
          </div>
          <span className="font-mono type-caption text-[#ECECEF]/90 truncate normal-case tracking-tight">
            {title}
          </span>
        </div>
        {rightSlot ? <div className="shrink-0">{rightSlot}</div> : null}
      </div>

      {/* Window Content */}
      <div className={`relative z-10 flex-1 ${bodyClassName}`}>{children}</div>
    </div>
  );
}
