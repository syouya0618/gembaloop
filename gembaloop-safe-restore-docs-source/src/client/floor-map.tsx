'use client';

import { useEffect, useState } from 'react';
import type { Shape } from '@/core/ops/places';
import { useOptionalPort, usePrefs } from './app';
import { zoneStateLabel } from './labels';

export interface MapZone {
  id: string;
  code: string;
  name: string;
  mapId: string | null;
  shape: Shape | null;
  state: string;
  openCount: number;
}

export interface MapInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  backgroundId?: string | null;
}

export const STATE_COLOR: Record<string, string> = { ok: 'var(--ok)', in_progress: 'var(--info)', attention: 'var(--danger)', no_data: 'var(--muted)' };
/** Non-colour cue for each state (drawn inside the zone next to the text label). */
export const STATE_GLYPH: Record<string, string> = { ok: '✓', in_progress: '●', attention: '!', no_data: '–' };

export function centroid(shape: Shape): [number, number] {
  if (shape.type === 'rect') return [shape.x + shape.w / 2, shape.y + shape.h / 2];
  const n = shape.points.length;
  return [shape.points.reduce((s, p) => s + p[0], 0) / n, shape.points.reduce((s, p) => s + p[1], 0) / n];
}

export function shapeBox(shape: Shape): { w: number; h: number } {
  if (shape.type === 'rect') return { w: shape.w, h: shape.h };
  const xs = shape.points.map((p) => p[0]);
  const ys = shape.points.map((p) => p[1]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export function useBackground(backgroundId: string | null | undefined): string | null {
  const port = useOptionalPort();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (backgroundId && port) port.photoUrl(backgroundId).then((u) => live && setUrl(u), () => undefined);
    return () => {
      live = false;
    };
  }, [port, backgroundId]);
  return url;
}

export function ShapeEl({ shape, ...rest }: { shape: Shape } & React.SVGProps<SVGRectElement & SVGPolygonElement>) {
  return shape.type === 'rect' ? <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={6} {...rest} /> : <polygon points={shape.points.map((p) => p.join(',')).join(' ')} {...rest} />;
}

/**
 * Read-only floor map. Each zone shows its code, name and state as TEXT plus a glyph and a distinct outline style,
 * so the state never depends on colour alone. Zones are keyboard-focusable buttons.
 */
export function FloorMapView({ map, zones, selectedId, onSelect, compact }: { map: MapInfo; zones: MapZone[]; selectedId?: string | null; onSelect?: (id: string) => void; compact?: boolean }) {
  const { locale, t } = usePrefs();
  const bg = useBackground(map.backgroundId);
  const placed = zones.filter((z) => z.mapId === map.id && z.shape);
  const unit = Math.max(map.width, map.height) / 100;
  return (
    <svg viewBox={`0 0 ${map.width} ${map.height}`} className="block h-auto w-full rounded-lg border border-line" style={{ background: 'var(--map-floor)' }} role="group" aria-label={t(`フロアマップ: ${map.name}`, `Floor map: ${map.name}`)}>
      <defs>
        <pattern id={`grid-${map.id}`} width={unit * 5} height={unit * 5} patternUnits="userSpaceOnUse">
          <path d={`M ${unit * 5} 0 L 0 0 0 ${unit * 5}`} fill="none" stroke="var(--line)" strokeWidth={unit * 0.08} />
        </pattern>
      </defs>
      {bg ? <image href={bg} x={0} y={0} width={map.width} height={map.height} preserveAspectRatio="xMidYMid meet" opacity={0.9} /> : <rect width={map.width} height={map.height} fill={`url(#grid-${map.id})`} />}
      {placed.map((z) => {
        const shape = z.shape as Shape;
        const [cx, cy] = centroid(shape);
        const box = shapeBox(shape);
        const color = STATE_COLOR[z.state] ?? 'var(--muted)';
        const selected = z.id === selectedId;
        const small = compact || box.w < unit * 22 || box.h < unit * 16;
        const openText = z.openCount > 0 ? t(` 未解決${z.openCount}件`, ` ${z.openCount} open`) : '';
        const label = `${z.code} ${z.name}: ${zoneStateLabel(z.state, locale)}${openText}`;
        return (
          <g
            key={z.id}
            // Interactive zones take their accessible name from the visible text (code, name, state);
            // the static variant (signage) is one labelled image.
            role={onSelect ? 'button' : 'img'}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={onSelect ? undefined : label}
            aria-pressed={onSelect ? selected : undefined}
            onClick={onSelect ? () => onSelect(z.id) : undefined}
            onKeyDown={onSelect ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(z.id); } } : undefined}
            style={{ cursor: onSelect ? 'pointer' : 'default', outline: 'none' }}
            className="group"
          >
            <ShapeEl shape={shape} fill={color} fillOpacity={selected ? 0.3 : 0.14} stroke={color} strokeWidth={unit * (selected ? 0.7 : z.state === 'attention' ? 0.5 : 0.3)} strokeDasharray={z.state === 'no_data' ? `${unit * 1.2} ${unit}` : undefined} className="group-focus-visible:[stroke-width:8]" />
            <text x={cx} y={cy - (small ? 0 : unit * 2.2)} textAnchor="middle" dominantBaseline="middle" fontSize={unit * (small ? 2.6 : 3)} fontWeight={700} fill="var(--text)">
              {z.code}
            </text>
            {!small && (
              <>
                <text x={cx} y={cy + unit * 1.2} textAnchor="middle" dominantBaseline="middle" fontSize={unit * 2.1} fill="var(--muted)">
                  {z.name}
                </text>
                <text x={cx} y={cy + unit * 4.6} textAnchor="middle" dominantBaseline="middle" fontSize={unit * 2.2} fontWeight={700} fill={color}>
                  <tspan aria-hidden>{STATE_GLYPH[z.state]} </tspan>
                  {zoneStateLabel(z.state, locale)}
                  {openText}
                </text>
              </>
            )}
            {small && (
              <>
                <text x={cx} y={cy + unit * 3} textAnchor="middle" dominantBaseline="middle" fontSize={unit * 2.4} fontWeight={700} fill={color} aria-hidden>
                  {STATE_GLYPH[z.state]}
                  {z.openCount > 0 ? ` ${z.openCount}` : ''}
                </text>
                {/* Too small for a visible caption: keep the state as text for assistive technology. */}
                <text x={cx} y={cy} fontSize={1} fillOpacity={0}>
                  {zoneStateLabel(z.state, locale)}
                  {openText}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function MapLegend() {
  const { locale } = usePrefs();
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {(['ok', 'in_progress', 'attention', 'no_data'] as const).map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded text-[10px] font-bold" style={{ color: STATE_COLOR[s], border: `1.5px ${s === 'no_data' ? 'dashed' : 'solid'} ${STATE_COLOR[s]}` }}>
            {STATE_GLYPH[s]}
          </span>
          {zoneStateLabel(s, locale)}
        </li>
      ))}
    </ul>
  );
}
