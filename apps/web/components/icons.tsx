import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 18): SVGProps<SVGSVGElement> => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
});
const mk = (d: React.ReactNode) => function Icon({ size, ...p }: P) { return <svg {...base(size)} {...p}>{d}</svg>; };

export const IShield = mk(<><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Z" /><path d="m8.8 12.2 2.2 2.2 4.4-4.6" /></>);
export const ILogo = ({ size = 22, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden {...p}>
    <path d="M12 2.5 4 5.7v5.8c0 4.9 3.4 9 8 10 4.6-1 8-5.1 8-10V5.7l-8-3.2Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <path d="M7 14.5c1.6-3.6 3.3-5.4 5-5.4s3.4 1.8 5 5.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <circle cx="12" cy="9.1" r="1.4" fill="currentColor" />
  </svg>
);
export const IGrid = mk(<><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>);
export const IMarkets = mk(<><path d="M3 20h18" /><path d="M6 16V10" /><path d="M10 16V6" /><path d="M14 16v-4" /><path d="M18 16V8" /></>);
export const ILayers = mk(<><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 13 9 5 9-5" /></>);
export const IVault = mk(<><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="12" cy="12" r="3.2" /><path d="M12 8.8V7M12 17v-1.8M15.2 12H17M7 12h1.8" /></>);
export const IPulse = mk(<path d="M3 12h4l2.5-6 4 12 2.5-6H21" />);
export const ISpark = mk(<><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><path d="m12 8 1.3 2.7L16 12l-2.7 1.3L12 16l-1.3-2.7L8 12l2.7-1.3L12 8Z" /></>);
export const IList = mk(<><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="4" cy="6" r=".8" /><circle cx="4" cy="12" r=".8" /><circle cx="4" cy="18" r=".8" /></>);
export const ICog = mk(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>);
export const ISun = mk(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>);
export const IMoon = mk(<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />);
export const IMenu = mk(<path d="M4 7h16M4 12h16M4 17h16" />);
export const IClose = mk(<path d="M6 6l12 12M18 6 6 18" />);
export const IChevron = mk(<path d="m9 6 6 6-6 6" />);
export const IChevronDown = mk(<path d="m6 9 6 6 6-6" />);
export const ICollapse = mk(<><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M9 4v16" /></>);
export const ICopy = mk(<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>);
export const IExternal = mk(<><path d="M14 4h6v6" /><path d="M20 4 11 13" /><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" /></>);
export const IWallet = mk(<><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v4" /><rect x="4" y="7.5" width="16" height="12" rx="2" /><path d="M16 13.5h1.5" /></>);
export const IAlert = mk(<><path d="M12 3.5 2.8 19.5h18.4L12 3.5Z" /><path d="M12 10v4M12 17h.01" /></>);
export const IInfo = mk(<><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>);
export const ICheck = mk(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IPlus = mk(<path d="M12 5v14M5 12h14" />);
export const IPause = mk(<><path d="M9 5v14M15 5v14" /></>);
export const IPlay = mk(<path d="M7 5v14l11-7L7 5Z" />);
export const ITrash = mk(<><path d="M4 7h16M10 11v6M14 11v6" /><path d="M5.5 7l1 12a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></>);
export const IArrowRight = mk(<path d="M5 12h14M13 6l6 6-6 6" />);
export const IArrowDown = mk(<path d="M12 5v14M6 13l6 6 6-6" />);
export const IArrowUp = mk(<path d="M12 19V5M6 11l6-6 6 6" />);
export const IFilter = mk(<path d="M4 7h16M7 12h10M10 17h4" />);
export const ISearch = mk(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>);
export const IBolt = mk(<path d="M13 2.5 4.5 13.5H12l-1 8 8.5-11H12l1-8Z" />);
export const ILock = mk(<><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>);
export const IRefresh = mk(<><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" /><path d="M20 20v-4h-4" /></>);
export const IFlask = mk(<><path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3" /><path d="M7 15h10" /></>);
export const IGauge = mk(<><path d="M4 16a8 8 0 1 1 16 0" /><path d="m12 16 4-5" /></>);
export const ISend = mk(<path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z" />);
export const IBook = mk(<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 21H20v-3M8.5 7.5h7" /></>);
export const ISwitch = mk(<><path d="M4 8h13M13.5 4.5 17 8l-3.5 3.5" /><path d="M20 16H7M10.5 12.5 7 16l3.5 3.5" /></>);
export const IBridge = mk(<><path d="M12 3v11M7.5 9.5 12 14l4.5-4.5" /><path d="M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15" /></>);
export const ICoins = mk(<><ellipse cx="9" cy="7" rx="5.5" ry="2.8" /><path d="M3.5 7v5c0 1.5 2.5 2.8 5.5 2.8" /><ellipse cx="15" cy="13" rx="5.5" ry="2.8" /><path d="M9.5 13v5c0 1.5 2.5 2.8 5.5 2.8s5.5-1.3 5.5-2.8v-5" /></>);
export const ITrendDown = mk(<><path d="m3 7 6 6 4-4 8 8" /><path d="M21 11v6h-6" /></>);
export const IClock = mk(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const ISliders = mk(<><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>);
export const IBell = mk(<><path d="M6 10a6 6 0 1 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>);
export const ICode = mk(<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5" />);
export const IReceipt = mk(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" /><path d="M9 8h6M9 12h6" /></>);
export const IDebt = mk(<><rect x="3" y="6" width="18" height="12" rx="2.5" /><circle cx="12" cy="12" r="2.6" /><path d="M6.5 12h.01M17.5 12h.01" /></>);
