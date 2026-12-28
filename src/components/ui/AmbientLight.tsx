interface AmbientLightProps {
  /** 'hero' renders brighter volumetric beams for the full-bleed hero; 'workbench' is tuned for reading comfort. */
  intensity?: 'hero' | 'workbench';
  /** Optional reactive state tint ('GO' boosts emerald light, 'HOLD' boosts coral-pink light). */
  gateTint?: 'GO' | 'HOLD' | null;
}

/**
 * Volumetric Ambient Light Layer (Design System v2 — Pillar 6).
 * Diffuses soft golden, coral-pink, and emerald light behind layered glass surfaces
 * without interfering with pointer events or WCAG text contrast.
 */
export function AmbientLight({ intensity = 'workbench', gateTint = null }: AmbientLightProps) {
  const opacityCls = intensity === 'hero' ? 'opacity-95' : 'opacity-75';

  return (
    <div className={`ambient-layer ${opacityCls}`} aria-hidden="true">
      {/* Primary golden moonbeam aura (top-right diagonal spill) */}
      <div className="ambient-orb ambient-orb--yellow" />

      {/* Warm coral counter-light (bottom-left) */}
      <div
        className="ambient-orb ambient-orb--pink"
        style={gateTint === 'HOLD' ? { opacity: 1, transform: 'scale(1.14)' } : undefined}
      />

      {/* Cool emerald verification glow (bottom-right) */}
      <div
        className="ambient-orb ambient-orb--green"
        style={gateTint === 'GO' ? { opacity: 1, transform: 'scale(1.18)' } : undefined}
      />
    </div>
  );
}
