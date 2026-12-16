'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { LuminousCore } from './luminous-core';
import { ANNOTATIONS, PHONE_ROW } from './landing-annotations';

export function HeroArt() {
  const art = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; cx: number; cy: number; u: number; compact: boolean; phone: boolean } | null>(null);

  useLayoutEffect(() => {
    const a = art.current, s = stage.current;
    if (!a || !s) return;
    const measure = () => {
      const ra = a.getBoundingClientRect(), rs = s.getBoundingClientRect();
      if (!ra.width || !rs.width) return;
      // Camera: fov 32°, so half the shorter stage side spans tan(16°) × 8.6 ≈ 2.466 world units.
      const u = Math.min(rs.width, rs.height) / 2 / 2.466;
      // Same breakpoints as globals.css: below 1024px the descriptions go, below 768px the labels sit in rows.
      const compact = !window.matchMedia('(min-width: 1024px)').matches;
      const phone = !window.matchMedia('(min-width: 768px)').matches;
      setGeo({ w: ra.width, h: ra.height, cx: rs.left - ra.left + rs.width / 2, cy: rs.top - ra.top + rs.height / 2, u, compact, phone });
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(a);
    return () => ro.disconnect();
  }, []);

  /** Widest desktop code label ("[ STABLE_RESERVE ]" at the technical-label size); right-side labels never pass the art box. */
const LABEL_MAX_W = 200;

/** Where an annotation's inspection box sits. Phones use evenly spaced rows instead of points on the core. */
  const point = (a: (typeof ANNOTATIONS)[number]): [number, number] => {
    if (!geo) return [0, 0];
    if (geo.phone) {
      const gap = Math.min(64, (geo.h - 48) / 4);
      const spread = Math.min(geo.w / 2 - 36, 1.7 * geo.u);
      const x = a.code === 'RISK_ENGINE' ? geo.cx - 0.12 * geo.u : geo.cx + (a.side === 'l' ? -spread : spread);
      return [x, geo.cy + PHONE_ROW[a.code] * gap];
    }
    return [geo.cx + a.at[0] * geo.u, geo.cy - a.at[1] * geo.u];
  };

  return (
    <div className="hero-art" ref={art}>
      <LuminousCore ref={stage} variant="hero" />
      {geo && (
        <div className="annotations">
          <svg viewBox={`0 0 ${geo.w} ${geo.h}`} preserveAspectRatio="none">
            {ANNOTATIONS.map((a, i) => {
              const [px, py] = point(a);
              const lx = a.label[0] * geo.w + (a.side === 'l' ? 190 : -8), ly = a.label[1] * geo.h + 8;
              const ex = a.side === 'l' ? Math.max(lx + 24, px - 60) : Math.min(lx - 24, px + 60);
              // Phones and tablets: a short horizontal leader from the box to its code, the same draw-in as desktop.
              const dir = a.side === 'l' ? 1 : -1;
              const d = geo.compact
                ? `M${(px + dir * 11).toFixed(1)},${py.toFixed(1)} H${(px + dir * 30).toFixed(1)}`
                : `M${px.toFixed(1)},${py.toFixed(1)} L${ex.toFixed(1)},${ly.toFixed(1)} L${lx.toFixed(1)},${ly.toFixed(1)}`;
              const delay = { animationDelay: `${0.5 + i * 0.18}s` };
              return (
                <g key={a.code}>
                  <path className="annot-line" d={d} style={delay} />
                  <rect className="annot-box" x={px - 11} y={py - 11} width="22" height="22" style={delay} />
                  <path className="annot-cross" d={`M${px - 4},${py} h8 M${px},${py - 4} v8`} style={delay} />
                </g>
              );
            })}
          </svg>
          {ANNOTATIONS.map((a, i) => {
            const delay = `${0.9 + i * 0.18}s`;
            if (geo.compact) {
              // Phones and tablets: each code sits beside its inspection box, so the artwork keeps its annotations.
              const [px, py] = point(a);
              // Left-side codes start right of their leader; right-side codes end left of it.
              const pos = a.side === 'l' ? { left: px + 34, top: py - 8 } : { right: geo.w - px + 34, top: py - 8 };
              return (
                <div key={a.code} className="annot-label" data-side={a.side} style={{ ...pos, animationDelay: delay }}>
                  <span className="technical-label">[ {a.code} ]</span>
                </div>
              );
            }
            return (
              <div key={a.code} className="annot-label" data-side={a.side}
                style={{ left: a.side === 'r' ? Math.min(a.label[0] * geo.w, geo.w - LABEL_MAX_W) : a.label[0] * geo.w, top: a.label[1] * geo.h, animationDelay: delay }}>
                <span className="technical-label">[ {a.code} ]</span>
              </div>
            );
          })}
        </div>
      )}
      <span className="crosshair is-tl" />
      <span className="crosshair is-br" />
    </div>
  );
}
