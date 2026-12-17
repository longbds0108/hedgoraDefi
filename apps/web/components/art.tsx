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
