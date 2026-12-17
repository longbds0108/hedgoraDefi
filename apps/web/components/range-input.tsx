'use client';

import type { CSSProperties } from 'react';

/** A slider whose filled part follows its value (--fill, read by the track in globals.css). */
export function RangeInput({ label, min, max, step, value, onChange, valueText }: { label: string; min: number; max: number; step: number; value: number; onChange: (n: number) => void; valueText?: string }) {
  const v = Math.min(max, Math.max(min, value));
  const fill = `${(((v - min) / (max - min)) * 100).toFixed(1)}%`;
  return (
    <input type="range" aria-label={label} aria-valuetext={valueText} min={min} max={max} step={step} value={v}
      onChange={(e) => onChange(Number(e.target.value))} style={{ '--fill': fill } as CSSProperties} />
  );
}
