'use client';

/*
 * three.js (LuminousCore) is loaded only on the landing page, after first paint. The fallbacks keep the layout
 * box the same size, so nothing moves when the art arrives. Without JavaScript the boxes stay empty.
 */
import dynamic from 'next/dynamic';

export const LazyHeroArt = dynamic(() => import('./landing-hero-art').then((m) => m.HeroArt), {
  ssr: false,
  loading: () => <div className="hero-art hero-art-fallback" aria-hidden />,
});

export const LazyLuminousCore = dynamic(() => import('./luminous-core').then((m) => m.LuminousCore), {
  ssr: false,
  loading: () => <div className="access-core-fallback" aria-hidden />,
});
