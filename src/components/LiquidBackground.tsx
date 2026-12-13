export const LiquidBackground = () => (
  <div
    aria-hidden="true"
    className="liquid-background fixed inset-0 -z-10 pointer-events-none overflow-hidden select-none"
    style={{ backgroundColor: 'var(--ts-canvas)' }}
  >
    <div className="liquid-ambient-mesh" />
    <div className="liquid-orb liquid-orb-peach" />
    <div className="liquid-orb liquid-orb-sky" />
    <div className="liquid-orb liquid-orb-lavender" />
    <div className="liquid-orb liquid-orb-horizon" />
    <div className="liquid-sheen" />
  </div>
);
