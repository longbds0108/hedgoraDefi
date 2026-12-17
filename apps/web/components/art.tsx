/** Line artwork shared by the app and the landing page. Decorative: every figure is hidden from screen readers. */

/** A loan held by its reserve: the collateral and the stablecoin orbit the Hedgora shield. */
export function ShieldArt({ size = 320 }: { size?: number }) {
  return (
    <svg className="art-shield" viewBox="0 0 320 260" width={size} aria-hidden>
      <defs>
        <radialGradient id="art-glow"><stop offset="0" stopColor="var(--primary)" stopOpacity=".34" /><stop offset="1" stopColor="var(--primary)" stopOpacity="0" /></radialGradient>
        <linearGradient id="art-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--primary)" stopOpacity=".95" /><stop offset="1" stopColor="var(--primary-fill)" /></linearGradient>
        <clipPath id="art-btc"><circle cx="0" cy="0" r="22" /></clipPath>
      </defs>
      <circle cx="160" cy="130" r="124" fill="url(#art-glow)" />
      <ellipse className="art-orbit" cx="160" cy="138" rx="136" ry="52" />
      <ellipse className="art-orbit is-dim" cx="160" cy="138" rx="104" ry="92" />
      <g className="art-float">
        <path d="M160 54c22 14 42 18 58 19v53c0 38-26 62-58 76-32-14-58-38-58-76V73c16-1 36-5 58-19Z" fill="url(#art-body)" />
        <path d="M160 54c22 14 42 18 58 19v53c0 38-26 62-58 76V54Z" fill="#ffffff" opacity=".1" />
        <path d="m134 127 18 18 36-38" fill="none" stroke="#ffffff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <g className="art-float is-b"><g transform="translate(38 118)"><circle r="27" fill="var(--surface-elevated)" /><image href="/tokens/btc.png" x="-22" y="-22" width="44" height="44" clipPath="url(#art-btc)" /></g></g>
      <g className="art-float is-c"><g transform="translate(284 152)"><circle r="27" fill="var(--surface-elevated)" /><image href="/tokens/usdc.png" x="-22" y="-22" width="44" height="44" clipPath="url(#art-btc)" /></g></g>
      <g className="art-float is-b"><g transform="translate(254 62)"><circle r="18" fill="var(--surface-elevated)" /><image href="/tokens/eurc.png" x="-14" y="-14" width="28" height="28" /></g></g>
    </svg>
  );
}

/** A price that falls to a line, then the loan lifted back up. No scale: it illustrates, it does not report. */
export function RescueArt() {
  return (
    <svg className="art-line" viewBox="0 0 340 220" aria-hidden>
      <defs><linearGradient id="rescue-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--success)" stopOpacity=".28" /><stop offset="1" stopColor="var(--success)" stopOpacity="0" /></linearGradient></defs>
      {[50, 100, 150].map((y) => <path key={y} d={`M16 ${y}H324`} stroke="var(--border)" strokeWidth="1" />)}
      <path d="M16 186H324" stroke="var(--danger)" strokeWidth="2" opacity=".75" />
      <path d="M16 134H324" stroke="var(--warning)" strokeWidth="2" strokeDasharray="6 7" />
      <path d="M170 134V76C196 80 222 98 252 92S304 78 324 82V186H170Z" fill="url(#rescue-fill)" />
      <path d="M170 134C204 152 238 176 324 208" stroke="var(--text-muted)" strokeWidth="2.5" strokeDasharray="3 7" fill="none" strokeLinecap="round" />
      <path d="M16 46C46 40 62 70 92 72S140 112 170 134" stroke="var(--primary)" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M170 134V76C196 80 222 98 252 92S304 78 324 82" stroke="var(--success)" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <g className="art-float"><circle cx="170" cy="134" r="20" fill="var(--primary-fill)" /><path d="m161 134 6 6 13-13" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>
    </svg>
  );
}

/** The health scale as a dial: danger, close, safe. The needle rests; there is no loan to measure yet. */
export function GaugeArt() {
  return (
    <svg className="art-line" viewBox="0 0 340 220" aria-hidden>
      <g fill="none" strokeWidth="20" strokeLinecap="round">
        <path d="M50 182A120 120 0 0 1 83 99" stroke="var(--danger)" />
        <path d="M104 81A120 120 0 0 1 182 62" stroke="var(--warning)" />
        <path d="M211 69A120 120 0 0 1 290 182" stroke="var(--success)" />
      </g>
      <circle cx="170" cy="182" r="76" fill="none" stroke="var(--border)" strokeDasharray="2 9" strokeWidth="2" />
      <path className="art-needle" d="M170 182 236 106" stroke="var(--text-primary)" strokeWidth="6" strokeLinecap="round" />
      <circle cx="170" cy="182" r="13" fill="var(--surface-elevated)" stroke="var(--text-primary)" strokeWidth="5" />
    </svg>
  );
}

/** Two stablecoins resting in a vault. */
export function VaultArt() {
  return (
    <svg className="art-line" viewBox="0 0 340 220" aria-hidden>
      <rect x="70" y="34" width="200" height="152" rx="26" fill="var(--surface-elevated)" stroke="var(--border-hover)" strokeWidth="2" />
      <rect x="88" y="52" width="164" height="116" rx="16" fill="var(--background-secondary)" stroke="var(--border)" strokeWidth="2" />
      <path d="M100 186v14M240 186v14" stroke="var(--border-hover)" strokeWidth="12" strokeLinecap="round" />
      <path d="M270 84h14v52h-14" fill="none" stroke="var(--success)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <g className="art-float is-b"><image href="/tokens/usdc.png" x="104" y="76" width="66" height="66" /></g>
      <g className="art-float is-c"><image href="/tokens/eurc.png" x="172" y="82" width="62" height="62" /></g>
    </svg>
  );
}

/** A dated list taking shape: placeholder bars, never figures. */
export function ActivityArt() {
  const rows = [['var(--success)', 120, 1], ['var(--primary)', 88, 0.72], ['var(--warning)', 104, 0.44]] as const;
  return (
    <svg className="art-line" viewBox="0 0 340 220" aria-hidden>
      <path d="M58 40V184" stroke="var(--border-hover)" strokeWidth="2" strokeDasharray="3 7" />
      {rows.map(([c, w, o], i) => (
        <g key={i} transform={`translate(0 ${18 + i * 64})`} opacity={o}>
          <rect x="88" y="0" width="228" height="52" rx="14" fill="var(--surface-elevated)" stroke="var(--border)" />
          <circle cx="58" cy="26" r="15" fill="var(--surface)" stroke={c} strokeWidth="4" /><circle cx="58" cy="26" r="5" fill={c} />
          <rect x="106" y="14" width={w} height="9" rx="4.5" fill="var(--text-muted)" /><rect x="106" y="31" width={w * 0.6} height="7" rx="3.5" fill="var(--border-hover)" />
          <rect x="266" y="20" width="34" height="12" rx="6" fill={c} opacity=".5" />
        </g>
      ))}
    </svg>
  );
}

/** Many chains, one way into Arc. */
export function BridgeArt() {
  const ys = [34, 72, 110, 148, 186];
  return (
    <svg className="art-line" viewBox="0 0 340 220" aria-hidden>
      {ys.map((y) => <path key={y} d={`M62 ${y}C150 ${y} 160 110 246 110`} stroke="var(--border-hover)" strokeWidth="2" fill="none" />)}
      <path className="art-dash" d="M62 72C150 72 160 110 246 110" stroke="var(--primary)" strokeWidth="4" fill="none" strokeLinecap="round" strokeDasharray="2 12" />
      {ys.map((y, i) => <circle key={y} cx="48" cy={y} r="13" fill="var(--surface-elevated)" stroke={i === 1 ? 'var(--primary)' : 'var(--border-hover)'} strokeWidth="3" />)}
      <circle cx="278" cy="110" r="40" fill="var(--surface-elevated)" stroke="var(--primary)" strokeWidth="3" />
      <image href="/eco/arc.png" x="254" y="86" width="48" height="48" />
      <g className="art-float"><image href="/tokens/usdc.png" x="136" y="72" width="38" height="38" /></g>
    </svg>
  );
}
