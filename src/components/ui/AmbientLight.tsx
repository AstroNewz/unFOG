interface AmbientLightProps {
  /** Optional reactive state tint ('GO' boosts emerald light, 'HOLD' boosts coral-pink light). */
  gateTint?: 'GO' | 'HOLD' | null;
}

/**
 * Volumetric Ambient Light Layer.
 * Diffuses subtle golden, coral-pink, and emerald light behind Glass-Brutalist surfaces
 * uniformly across every page.
 */
export function AmbientLight({ gateTint = null }: AmbientLightProps) {
  return (
    <div className="ambient-layer opacity-80" aria-hidden="true">
      <div className="ambient-orb ambient-orb--yellow" />
      <div
        className="ambient-orb ambient-orb--pink"
        style={gateTint === 'HOLD' ? { opacity: 1, transform: 'scale(1.12)' } : undefined}
      />
      <div
        className="ambient-orb ambient-orb--green"
        style={gateTint === 'GO' ? { opacity: 1, transform: 'scale(1.15)' } : undefined}
      />
    </div>
  );
}
