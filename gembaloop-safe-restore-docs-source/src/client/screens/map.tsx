'use client';

import { ArrowLeft, ChevronRight, ImagePlus, MousePointer2, Package, Pencil, Play, Plus, Printer, Save, Spline, Square, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { can } from '@/core/domain/rules';
import type { MapRow, Shape, ZoneRow } from '@/core/ops/places';
import { A, newRequestId, useAction, useApp, useOp, usePrefs, useRoute, useToasts } from '../app';
import { centroid, FloorMapView, MapLegend, ShapeEl, STATE_COLOR, useBackground } from '../floor-map';
import { fmtDateTime, fmtDay } from '../labels';
import { Badge, Btn, Card, Dialog, Empty, Field, OverdueBadge, PageHeader, PhotoPicker, QueryView, Seg, StatusBadge, ZoneStateBadge } from '../ui';
import { PeerLink } from './integration';

const useActor = () => {
  const { me } = useApp();
  return { id: me.user.id, role: me.user.role, name: me.user.name };
};

// ------------------------------------------------------------------ editor
type Tool = 'select' | 'rect' | 'poly';
type Drag = { kind: 'move'; id: string; start: [number, number]; orig: Shape } | { kind: 'corner'; id: string; corner: number; orig: Shape } | { kind: 'vertex'; id: string; index: number } | { kind: 'draw'; start: [number, number] };

const round = (n: number) => Math.round(n);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function moveShape(s: Shape, dx: number, dy: number): Shape {
  return s.type === 'rect' ? { ...s, x: round(s.x + dx), y: round(s.y + dy) } : { ...s, points: s.points.map(([x, y]) => [round(x + dx), round(y + dy)] as [number, number]) };
}

function MapEditor({ map, zones, onDone }: { map: MapRow; zones: ZoneRow[]; onDone: () => void }) {
  const { port } = useApp();
  const { t } = usePrefs();
  const { push } = useToasts();
  const act = useAction();
  const svg = useRef<SVGSVGElement>(null);
  const bg = useBackground(map.backgroundId);
  const [shapes, setShapes] = useState<Record<string, Shape | null>>(() => Object.fromEntries(zones.filter((z) => z.mapId === map.id || !z.shape).map((z) => [z.id, z.mapId === map.id ? z.shape : null])));
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [target, setTarget] = useState('');
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [ghost, setGhost] = useState<Shape | null>(null);
  const [dirty, setDirty] = useState(false);
  const unit = Math.max(map.width, map.height) / 100;
  const editable = zones.filter((z) => z.id in shapes);
  const unplaced = editable.filter((z) => !shapes[z.id]);

  const point = (e: { clientX: number; clientY: number }): [number, number] => {
    const el = svg.current;
    const ctm = el?.getScreenCTM();
    if (!el || !ctm) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [clamp(round(p.x), 0, map.width), clamp(round(p.y), 0, map.height)];
  };
  const put = (id: string, s: Shape | null) => {
    setShapes((cur) => ({ ...cur, [id]: s }));
    setDirty(true);
  };

  const onDown = (e: React.PointerEvent) => {
    if (tool === 'rect' && target) {
      (e.target as Element).setPointerCapture?.(e.pointerId);
      setDrag({ kind: 'draw', start: point(e) });
    } else if (tool === 'poly' && target) {
      setDraft((d) => [...d, point(e)]);
    } else if (tool === 'select') setSelected(null);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const [x, y] = point(e);
    if (drag.kind === 'draw') {
      const [sx, sy] = drag.start;
      setGhost({ type: 'rect', x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx), h: Math.abs(y - sy) });
    } else if (drag.kind === 'move') {
      put(drag.id, moveShape(drag.orig, x - drag.start[0], y - drag.start[1]));
    } else if (drag.kind === 'corner' && drag.orig.type === 'rect') {
      const o = drag.orig;
      const left = drag.corner === 0 || drag.corner === 3;
      const top = drag.corner === 0 || drag.corner === 1;
      const x1 = left ? Math.min(x, o.x + o.w - 8) : o.x;
      const y1 = top ? Math.min(y, o.y + o.h - 8) : o.y;
      const x2 = left ? o.x + o.w : Math.max(x, o.x + 8);
      const y2 = top ? o.y + o.h : Math.max(y, o.y + 8);
      put(drag.id, { type: 'rect', x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    } else if (drag.kind === 'vertex') {
      const s = shapes[drag.id];
      if (s?.type === 'poly') put(drag.id, { ...s, points: s.points.map((p, i) => (i === drag.index ? ([x, y] as [number, number]) : p)) });
    }
  };
  const onUp = () => {
    if (drag?.kind === 'draw' && ghost?.type === 'rect' && target) {
      if (ghost.w >= 8 && ghost.h >= 8) {
        put(target, ghost);
        setSelected(target);
        setTarget('');
        setTool('select');
      } else push('info', t('ドラッグして矩形を描いてください', 'Drag to draw a rectangle'));
    }
    setGhost(null);
    setDrag(null);
  };
  const finishPoly = () => {
    if (draft.length >= 3 && target) {
      put(target, { type: 'poly', points: draft });
      setSelected(target);
      setTarget('');
      setTool('select');
    } else push('info', t('多角形は3点以上をクリックしてください', 'Click at least three points for a polygon'));
    setDraft([]);
  };
  const addVertex = () => {
    const s = selected ? shapes[selected] : null;
    if (!selected || s?.type !== 'poly') return;
    // Insert at the midpoint of the longest edge.
    let best = 0;
    let len = -1;
    s.points.forEach((p, i) => {
      const q = s.points[(i + 1) % s.points.length] as [number, number];
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
      if (d > len) {
        len = d;
        best = i;
      }
    });
    const a = s.points[best] as [number, number];
    const b = s.points[(best + 1) % s.points.length] as [number, number];
    const pts = [...s.points];
    pts.splice(best + 1, 0, [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)]);
    put(selected, { ...s, points: pts });
  };
  const toPolygon = () => {
    const s = selected ? shapes[selected] : null;
    if (selected && s?.type === 'rect') put(selected, { type: 'poly', points: [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]] });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const s = selected ? shapes[selected] : null;
    if (e.key === 'Escape') {
      setDraft([]);
      setTool('select');
      return;
    }
    if (e.key === 'Enter' && tool === 'poly') return finishPoly();
    if (!selected || !s) return;
    const step = e.shiftKey ? 1 : 10;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const mv = d[e.key];
    if (mv) {
      e.preventDefault();
      put(selected, moveShape(s, mv[0], mv[1]));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      put(selected, null);
      setSelected(null);
    }
  };

  const save = async () => {
    const changed = editable.filter((z) => JSON.stringify(shapes[z.id] ?? null) !== JSON.stringify(z.mapId === map.id ? z.shape : null));
    const r = await act.run(() => port.call('zones.saveShapes', { mapId: map.id, shapes: changed.map((z) => ({ id: z.id, version: z.version, shape: shapes[z.id] ?? null })) }), { ok: t('マップを保存しました', 'Map saved') });
    if (r) onDone();
  };

  const sel = selected ? shapes[selected] : null;
  const handles: { x: number; y: number; onDown: (e: React.PointerEvent) => void; key: string }[] = [];
  if (selected && sel?.type === 'rect') {
    [[sel.x, sel.y], [sel.x + sel.w, sel.y], [sel.x + sel.w, sel.y + sel.h], [sel.x, sel.y + sel.h]].forEach(([x, y], i) =>
      handles.push({ x: x as number, y: y as number, key: `c${i}`, onDown: (e) => { e.stopPropagation(); (e.target as Element).setPointerCapture?.(e.pointerId); setDrag({ kind: 'corner', id: selected, corner: i, orig: sel }); } }),
    );
  } else if (selected && sel?.type === 'poly') {
    sel.points.forEach(([x, y], i) => handles.push({ x, y, key: `v${i}`, onDown: (e) => { e.stopPropagation(); (e.target as Element).setPointerCapture?.(e.pointerId); setDrag({ kind: 'vertex', id: selected, index: i }); } }));
  }

  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center gap-2 p-2">
        <Seg label={t('ツール', 'Tool')} value={tool} onChange={(v) => { setTool(v); setDraft([]); }} options={[{ value: 'select', label: <span className="flex items-center gap-1"><MousePointer2 size={15} aria-hidden />{t('選択・移動', 'Select')}</span> }, { value: 'rect', label: <span className="flex items-center gap-1"><Square size={15} aria-hidden />{t('矩形', 'Rect')}</span> }, { value: 'poly', label: <span className="flex items-center gap-1"><Spline size={15} aria-hidden />{t('多角形', 'Polygon')}</span> }]} />
        {tool !== 'select' && (
          <select className="input !w-auto" aria-label={t('配置する区画', 'Zone to place')} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{t('配置する区画を選択…', 'Choose the zone to place…')}</option>
            {unplaced.map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}
          </select>
        )}
        {tool === 'poly' && draft.length > 0 && <Btn small primary onClick={finishPoly}>{t(`多角形を確定（${draft.length}点）`, `Finish polygon (${draft.length} points)`)}</Btn>}
        {selected && sel && (
          <>
            {sel.type === 'rect' && <Btn small onClick={toPolygon}>{t('多角形に変換', 'Convert to polygon')}</Btn>}
            {sel.type === 'poly' && <Btn small onClick={addVertex}>{t('頂点を追加', 'Add vertex')}</Btn>}
            {sel.type === 'poly' && sel.points.length > 3 && <Btn small onClick={() => put(selected, { ...sel, points: sel.points.slice(0, -1) })}>{t('頂点を削除', 'Remove vertex')}</Btn>}
            <Btn small danger icon={<Trash2 size={14} aria-hidden />} onClick={() => { put(selected, null); setSelected(null); }}>{t('マップから外す', 'Remove from map')}</Btn>
          </>
        )}
        <span className="ml-auto flex items-center gap-1">
          <Btn small aria-label={t('縮小', 'Zoom out')} onClick={() => setZoom((z) => clamp(z - 0.25, 0.5, 3))}><ZoomOut size={15} aria-hidden /></Btn>
          <span className="w-12 text-center text-sm tabular-nums">{Math.round(zoom * 100)}%</span>
          <Btn small aria-label={t('拡大', 'Zoom in')} onClick={() => setZoom((z) => clamp(z + 0.25, 0.5, 3))}><ZoomIn size={15} aria-hidden /></Btn>
        </span>
      </div>
      <p className="text-xs text-muted">
        {tool === 'select' ? t('区画をドラッグで移動、ハンドルで変形。キーボード: 矢印キーで移動（Shiftで微調整）、Deleteでマップから外す。', 'Drag a zone to move it, drag handles to reshape. Keyboard: arrow keys move (Shift = fine), Delete removes it from the map.') : tool === 'rect' ? t('配置する区画を選び、マップ上をドラッグして矩形を描きます。', 'Choose a zone, then drag on the map to draw a rectangle.') : t('配置する区画を選び、マップ上を順にクリック（3点以上）→「多角形を確定」または Enter。', 'Choose a zone, click three or more points, then “Finish polygon” or Enter.')}
      </p>
      <div className="scroll-x rounded-lg border border-line" style={{ maxHeight: '70dvh', overflowY: 'auto' }}>
        <svg ref={svg} viewBox={`0 0 ${map.width} ${map.height}`} style={{ width: `${zoom * 100}%`, minWidth: zoom > 1 ? undefined : '100%', background: 'var(--map-floor)', touchAction: 'none', display: 'block' }} tabIndex={0} role="application" aria-label={t('フロアマップ編集', 'Floor map editor')} onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {bg && <image href={bg} x={0} y={0} width={map.width} height={map.height} preserveAspectRatio="xMidYMid meet" opacity={0.85} />}
          {editable.map((z) => {
            const s = shapes[z.id];
            if (!s) return null;
            const [cx0, cy0] = centroid(s);
            const isSel = z.id === selected;
            return (
              <g key={z.id}>
                <ShapeEl
                  shape={s}
                  fill={STATE_COLOR[z.state] ?? 'var(--muted)'}
                  fillOpacity={isSel ? 0.35 : 0.16}
                  stroke={isSel ? 'var(--accent)' : (STATE_COLOR[z.state] ?? 'var(--muted)')}
                  strokeWidth={unit * (isSel ? 0.6 : 0.3)}
                  style={{ cursor: tool === 'select' ? 'move' : 'crosshair' }}
                  onPointerDown={(e: React.PointerEvent) => {
                    if (tool !== 'select') return;
                    e.stopPropagation();
                    (e.target as Element).setPointerCapture?.(e.pointerId);
                    setSelected(z.id);
                    setDrag({ kind: 'move', id: z.id, start: point(e), orig: s });
                  }}
                />
                <text x={cx0} y={cy0} textAnchor="middle" dominantBaseline="middle" fontSize={unit * 2.6} fontWeight={700} fill="var(--text)" pointerEvents="none">
                  {z.code}
                </text>
                <text x={cx0} y={cy0 + unit * 3} textAnchor="middle" dominantBaseline="middle" fontSize={unit * 1.9} fill="var(--muted)" pointerEvents="none">
                  {z.name}
                </text>
              </g>
            );
          })}
          {ghost && <ShapeEl shape={ghost} fill="var(--accent)" fillOpacity={0.2} stroke="var(--accent)" strokeWidth={unit * 0.3} strokeDasharray={`${unit} ${unit}`} pointerEvents="none" />}
          {draft.length > 0 && <polyline points={draft.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={unit * 0.4} strokeDasharray={`${unit} ${unit}`} pointerEvents="none" />}
          {draft.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={unit * 0.9} fill="var(--accent)" pointerEvents="none" />)}
          {handles.map((h) => <rect key={h.key} x={h.x - unit * 1.4} y={h.y - unit * 1.4} width={unit * 2.8} height={unit * 2.8} rx={unit * 0.4} fill="var(--panel)" stroke="var(--accent)" strokeWidth={unit * 0.35} style={{ cursor: 'grab' }} onPointerDown={h.onDown} />)}
        </svg>
      </div>
      {unplaced.length > 0 && <p className="text-sm text-muted">{t('未配置', 'Not placed')}: {unplaced.map((z) => z.code).join(', ')}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Btn onClick={onDone}>{t('編集をやめる', 'Cancel')}</Btn>
        <Btn primary icon={<Save size={16} aria-hidden />} busy={act.saving} disabled={!dirty} onClick={save}>{t('マップを保存', 'Save map')}</Btn>
      </div>
    </div>
  );
}

function MapSettings({ map, open, onClose, onCreated }: { map: MapRow | null; open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { port } = useApp();
  const { t } = usePrefs();
  const act = useAction();
  const [name, setName] = useState('');
  const [width, setWidth] = useState(1200);
  const [height, setHeight] = useState(700);
  useEffect(() => {
    setName(map?.name ?? '');
    setWidth(map?.width ?? 1200);
    setHeight(map?.height ?? 700);
  }, [map, open]);
  const save = async () => {
    const r = await act.run(() => port.call('maps.save', { id: map?.id, version: map?.version, name, width, height }), { ok: t('保存しました', 'Saved') });
    if (r) {
      if (!map) onCreated(r.id);
      onClose();
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title={map ? t('マップの設定', 'Map settings') : t('マップを追加', 'Add a map')} footer={<><Btn onClick={onClose}>{t('キャンセル', 'Cancel')}</Btn><Btn primary busy={act.saving} disabled={name.trim() === ''} onClick={save}>{t('保存', 'Save')}</Btn></>}>
      <div className="space-y-3">
        <Field label={t('名前', 'Name')}>{(id) => <input id={id} className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('例：第1工場 1F', 'e.g. Plant 1, ground floor')} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('幅（座標単位）', 'Width (units)')}>{(id) => <input id={id} className="input" type="number" min={100} max={10000} value={width} onChange={(e) => setWidth(Number(e.target.value))} />}</Field>
          <Field label={t('高さ（座標単位）', 'Height (units)')}>{(id) => <input id={id} className="input" type="number" min={100} max={10000} value={height} onChange={(e) => setHeight(Number(e.target.value))} />}</Field>
        </div>
        {map && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <PhotoPicker label={<><ImagePlus size={15} aria-hidden />{t('背景画像をアップロード', 'Upload background')}</>} busy={act.saving} onPick={(file) => act.run(() => port.upload({ ownerType: 'map', ownerId: map.id, kind: 'background', file }), { ok: t('背景画像を設定しました', 'Background set') })} />
            {map.backgroundId && <Btn small onClick={() => act.run(() => port.call('maps.clearBackground', { id: map.id, version: map.version }), { ok: t('背景画像を外しました', 'Background removed') })}>{t('背景を外す', 'Remove background')}</Btn>}
            <Btn small danger className="ml-auto" onClick={() => { if (window.confirm(t('このマップを削除しますか？区画は残り、未配置になります。', 'Delete this map? Zones are kept and become unplaced.'))) void act.run(() => port.call('maps.delete', { id: map.id })).then((r) => r && onClose()); }}>{t('マップを削除', 'Delete map')}</Btn>
          </div>
        )}
        <p className="text-xs text-muted">{t('背景画像は任意です。画像がなくても矩形・多角形で簡易図を作成できます。', 'A background image is optional: you can draw a simple plan with rectangles and polygons.')}</p>
      </div>
    </Dialog>
  );
}

export function MapScreen() {
  const { t, locale } = usePrefs();
  const { me } = useApp();
  const actor = useActor();
  const route = useRoute();
  const maps = useOp('maps.list');
  const zones = useOp('zones.list', {});
  const [mapId, setMapId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState<'edit' | 'new' | null>(null);
  const map = maps.data?.find((m) => m.id === mapId) ?? maps.data?.[0] ?? null;
  const zone = zones.data?.find((z) => z.id === selected);
  const staff = can.manageWork(actor);
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('フロアマップ', 'Floor map')}
        sub={t('区画ごとの点検・指摘・改善の状態を表示します。', 'Shows the inspection / finding / improvement state of every zone.')}
        actions={
          <>
            {(maps.data?.length ?? 0) > 1 && (
              <select className="input !w-auto" aria-label={t('表示するマップ', 'Map')} value={map?.id ?? ''} onChange={(e) => { setMapId(e.target.value); setEditing(false); }}>
                {maps.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            )}
            {staff && map && !editing && <Btn icon={<Pencil size={16} aria-hidden />} onClick={() => setEditing(true)}>{t('区画を編集', 'Edit zones')}</Btn>}
            {staff && map && <Btn onClick={() => setSettings('edit')}>{t('マップ設定', 'Map settings')}</Btn>}
            {staff && <Btn icon={<Plus size={16} aria-hidden />} onClick={() => setSettings('new')}>{t('マップ追加', 'Add map')}</Btn>}
          </>
        }
      />
      <QueryView q={maps}>
        {() => (
          <QueryView q={zones}>
            {(zs) =>
              !map ? (
                <Card><Empty title={t('フロアマップがまだありません', 'No floor map yet')} hint={t('「マップ追加」で作成し、区画を描いて配置します。背景画像は無くても構いません。', 'Create one with “Add map” and draw the zones. A background image is optional.')} /></Card>
              ) : editing ? (
                <Card title={t(`編集中: ${map.name}`, `Editing: ${map.name}`)}><MapEditor key={map.id} map={map} zones={zs} onDone={() => setEditing(false)} /></Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <Card title={map.name}>
                    <FloorMapView map={map} zones={zs} selectedId={selected} onSelect={setSelected} />
                    <div className="mt-3"><MapLegend /></div>
                  </Card>
                  <div className="space-y-4">
                    <Card title={zone ? t(`選択中: ${zone.code}`, `Selected: ${zone.code}`) : t('区画を選択', 'Select a zone')}>
                      {!zone ? (
                        <p className="text-sm text-muted">{t('マップ上の区画を選ぶと詳細を表示します。', 'Pick a zone on the map to see its details.')}</p>
                      ) : (
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                          <dt className="text-muted">{t('名称', 'Name')}</dt><dd className="font-semibold">{zone.name}</dd>
                          <dt className="text-muted">{t('状態', 'State')}</dt><dd><ZoneStateBadge state={zone.state} /></dd>
                          <dt className="text-muted">{t('最終点検', 'Last inspection')}</dt><dd>{zone.lastInspectedAt ? fmtDateTime(zone.lastInspectedAt, locale, me.org.timezone) : t('記録なし', 'none')}{zone.lastNg ? ` ・ NG ${zone.lastNg}` : ''}</dd>
                          <dt className="text-muted">{t('未解決', 'Open')}</dt><dd>{zone.openCount}{zone.overdueCount > 0 && <span className="ml-2 font-bold text-danger">{t(`うち期限超過 ${zone.overdueCount}`, `${zone.overdueCount} overdue`)}</span>}</dd>
                          <dt className="text-muted">{t('最終更新', 'Updated')}</dt><dd>{fmtDateTime(zone.updatedAt, locale, me.org.timezone)}</dd>
                          <dd className="col-span-2 pt-2"><Btn primary onClick={() => route.go(`/zones/${zone.id}`)}>{t('詳細を見る', 'Details')}<ChevronRight size={15} aria-hidden /></Btn></dd>
                        </dl>
                      )}
                    </Card>
                    <Card title={t('区画・設備一覧', 'Zones & equipment')} bodyClass="p-0">
                      <ul className="max-h-96 divide-y divide-line overflow-y-auto text-sm">
                        {zs.map((z) => (
                          <li key={z.id}>
                            <A to={`/zones/${z.id}`} className="flex min-h-11 items-center gap-2 px-4 py-2 hover:bg-panel2">
                              <span className="w-14 shrink-0 font-bold">{z.code}</span>
                              <span className="min-w-0 flex-1 truncate">{z.name}</span>
                              {!z.shape && <Badge>{t('未配置', 'Unplaced')}</Badge>}
                              <ZoneStateBadge state={z.state} />
                            </A>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  </div>
                </div>
              )
            }
          </QueryView>
        )}
      </QueryView>
      <MapSettings map={settings === 'edit' ? map : null} open={settings !== null} onClose={() => setSettings(null)} onCreated={setMapId} />
    </div>
  );
}

// ------------------------------------------------------------------ zone detail
function InventoryPanel({ zoneId, staff }: { zoneId: string; staff: boolean }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const status = useOp('integration.status');
  const active = Boolean(status.data?.configured);
  const inv = useOp('inventory.zone', { zoneId }, { enabled: active });
  const catalog = useOp('inventory.catalog', {}, { enabled: active && staff && status.data?.status === 'connected' });
  const act = useAction();
  const [loc, setLoc] = useState('');
  const [confirm, setConfirm] = useState<{ zoneCode: string; zoneName: string }[] | null>(null);
  // Integration off → no panel, no requests.
  if (!active || !status.data) return null;
  const add = async (confirmExisting: boolean) => {
    const r = await act.run(() => port.call('zoneLinks.add', { zoneId, locationId: loc, confirmExisting }));
    if (r?.needsConfirm) setConfirm(r.existing);
    else if (r?.added) {
      setConfirm(null);
      setLoc('');
    }
  };
  const lines = inv.data?.lines;
  return (
    <Card title={<span className="flex items-center gap-2"><Package size={16} aria-hidden />{t('棚卸し（Inventory Hub）', 'Physical count (Inventory Hub)')}{status.data.mock && <Badge tone="info">{t('模擬連携', 'Mock')}</Badge>}</span>} actions={<PeerLink status={status.data} />}>
      {status.data.status !== 'connected' && <p className="mb-2 rounded-lg border border-line bg-warn-soft p-2 text-sm text-warn">{t('Inventory Hub に接続できていません。棚卸し情報は表示できませんが、点検・是正はそのまま使えます。', 'Inventory Hub is not connected. Count data is unavailable; inspections and improvements work as usual.')}</p>}
      <QueryView q={inv} rows={2}>
        {(d) => (
          <div className="space-y-3 text-sm">
            {d.links.length === 0 ? (
              <p className="text-muted">{t('この区画に関連付けた保管場所はありません。', 'No storage location is linked to this zone.')}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {d.links.map((l) => (
                  <li key={l.id} className="flex items-center gap-1 rounded-full border border-line py-0.5 pl-3 pr-1">
                    {l.name ?? t('保管場所名は非表示', 'Storage location name hidden')}
                    {l.orphan && <Badge tone="warn">{t('孤立', 'Orphaned')}</Badge>}
                    {l.inactive && <Badge>{t('無効', 'Inactive')}</Badge>}
                    {staff && <button type="button" className="rounded-full p-1.5 text-muted hover:text-danger" aria-label={(l.name ? t(`${l.name} の関連付けを解除`, `Unlink ${l.name}`) : t('関連付けを解除', 'Unlink location'))} onClick={() => act.run(() => port.call('zoneLinks.remove', { id: l.id }), { ok: t('関連付けを解除しました', 'Unlinked') })}><Trash2 size={13} aria-hidden /></button>}
                  </li>
                ))}
              </ul>
            )}
            {d.snapshot && lines?.data && (
              <>
                <p className="text-xs text-muted">
                  {t('出典', 'Source')}: {d.snapshot.name} ・ {t('確定出力', 'Exported')} {fmtDateTime(d.snapshot.exportedAt, locale, me.org.timezone)} ・ {t('取得', 'Fetched')} {fmtDateTime(lines.fetchedAt, locale, me.org.timezone)}
                  {lines.stale && <Badge tone="warn" className="ml-2">{t('古い情報（最新を取得できませんでした）', 'Stale (latest could not be fetched)')}</Badge>}
                </p>
                {lines.data.length === 0 ? <p className="text-muted">{t('この保管場所の棚卸し行はありません。', 'No count lines for these locations.')}</p> : (
                  <div className="scroll-x" tabIndex={0}>
                    <table className="table">
                      <thead><tr><th>SKU</th><th>{t('品名', 'Item')}</th><th className="!text-right">{t('棚卸し数', 'Counted')}</th></tr></thead>
                      <tbody>
                        {lines.data.map((ln) => (
                          <tr key={ln.id}>
                            <td>{ln.sku}</td>
                            <td>{ln.name}</td>
                            {/* null = not counted, 0 = counted zero: two different facts. */}
                            <td className="text-right tabular-nums">{ln.quantity === null ? <Badge>{t('未入力', 'Not counted')}</Badge> : <>{ln.quantity} {ln.unit}</>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="text-xs text-muted">{t('棚卸し数は測定時点の数量で、現在庫ではありません。不足の自動判定は行いません。', 'Counts are quantities at the time of counting, not live stock. No shortage is inferred automatically.')}</p>
              </>
            )}
            {d.links.length > 0 && !d.snapshot && status.data?.status === 'connected' && <p className="text-muted">{t('確定出力済みの棚卸しはまだありません。', 'There is no exported count yet.')}</p>}
          </div>
        )}
      </QueryView>
      {staff && status.data.status === 'connected' && catalog.data?.data && (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <select className="input !w-auto min-w-48 flex-1" aria-label={t('関連付ける保管場所', 'Location to link')} value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">{t('保管場所を選択…', 'Choose a location…')}</option>
            {catalog.data.data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <Btn small busy={act.saving} disabled={!loc} onClick={() => add(false)}>{t('関連付ける', 'Link')}</Btn>
        </div>
      )}
      <Dialog open={confirm !== null} onClose={() => setConfirm(null)} title={t('既存の関連付けがあります', 'This location is already linked')} footer={<><Btn onClick={() => setConfirm(null)}>{t('やめる', 'Cancel')}</Btn><Btn primary busy={act.saving} onClick={() => add(true)}>{t('確認して追加', 'Confirm and add')}</Btn></>}>
        <p className="text-sm">{t('この保管場所は次の区画にも関連付けられています。区画と保管場所は多対多にできます。', 'This location is also linked to the zones below. Many-to-many links are allowed.')}</p>
        <ul className="mt-2 list-disc pl-5 text-sm">{confirm?.map((z) => <li key={z.zoneCode}>{z.zoneCode} {z.zoneName}</li>)}</ul>
      </Dialog>
    </Card>
  );
}

function QrCard({ zoneId }: { zoneId: string }) {
  const { t } = usePrefs();
  const [open, setOpen] = useState(false);
  const qr = useOp('zones.qr', { id: zoneId }, { enabled: open });
  const src = useMemo(() => (qr.data ? `data:image/svg+xml;utf8,${encodeURIComponent(qr.data.svg)}` : null), [qr.data]);
  return (
    <Card title={t('QRラベル', 'QR label')}>
      {!open ? (
        <Btn onClick={() => setOpen(true)}>{t('QRを表示', 'Show QR')}</Btn>
      ) : (
        <QueryView q={qr} rows={2}>
          {(d) => (
            <div className="space-y-2 text-sm">
              <div id="qr-print" className="inline-block rounded-lg border border-line bg-white p-3 text-center text-black">
                {/* eslint-disable-next-line @next/next/no-img-element -- inline SVG data URL generated locally */}
                {src && <img src={src} alt={t(`${d.code} のQRコード`, `QR code for ${d.code}`)} width={168} height={168} />}
                <p className="mt-1 text-base font-bold">{d.code} {d.name}</p>
                <p className="font-mono text-xs tracking-widest">{d.qrCode}</p>
              </div>
              <p className="text-xs text-muted">{t('QRにはこの区画のページURLだけが入っています（秘密情報なし）。読み取り後もログインと閲覧権限が必要です。カメラが使えないときは下のコードを「QR・コード」に入力します。', 'The QR only holds this zone’s page URL (no secret). Login and permission are still required after scanning. If a camera is unavailable, type the code under “QR / code”.')}</p>
              <Btn small icon={<Printer size={15} aria-hidden />} onClick={() => { document.body.dataset.print = 'qr'; window.addEventListener('afterprint', () => { delete document.body.dataset.print; }, { once: true }); window.print(); }}>{t('ラベルを印刷', 'Print label')}</Btn>
            </div>
          )}
        </QueryView>
      )}
    </Card>
  );
}

export function ZoneScreen({ id }: { id: string }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const actor = useActor();
  const route = useRoute();
  const act = useAction();
  const q = useOp('zones.get', { id });
  const imps = useOp('improvements.list', { zoneId: id, statuses: ['open', 'in_progress', 'review'], pageSize: 10 });
  const insps = useOp('inspections.list', { zoneId: id, status: 'submitted', pageSize: 5 });
  const start = (templateId: string) =>
    act.run(async () => {
      const r = await port.call('inspections.start', { templateId, zoneId: id, clientRequestId: newRequestId() });
      route.go(`/inspections/${r.id}`);
    });
  return (
    <QueryView q={q} rows={6}>
      {(d) => {
        const z = d.zone;
        const recommended = d.templates.filter((x) => d.recommendedTemplateIds.includes(x.id));
        const others = d.templates.filter((x) => !d.recommendedTemplateIds.includes(x.id));
        return (
          <div className="space-y-4">
            <PageHeader
              back={<A to="/map" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-muted"><ArrowLeft size={15} aria-hidden />{t('フロアマップへ戻る', 'Back to map')}</A>}
              title={<><span className="mr-2 text-muted">{z.code}</span>{z.name}</>}
              sub={<span className="flex flex-wrap items-center gap-2"><ZoneStateBadge state={z.state} /><span>{t('最終点検', 'Last inspection')}: {z.lastInspectedAt ? fmtDateTime(z.lastInspectedAt, locale, me.org.timezone) : t('記録なし', 'none')}</span><span>{t('最終更新', 'Updated')}: {fmtDateTime(z.updatedAt, locale, me.org.timezone)}</span></span>}
              actions={can.record(actor) ? <A to={`/improvements/new?zoneId=${z.id}`} className="btn"><Plus size={16} aria-hidden />{t('気づきを登録', 'Report a finding')}</A> : undefined}
            />
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {can.record(actor) && (
                <Card title={t('点検を開始', 'Start a check')}>
                  {d.templates.length === 0 ? <p className="text-sm text-muted">{t('公開済みのチェックリストがありません。', 'No published checklist.')}</p> : (
                    <div className="flex flex-wrap gap-2">
                      {[...recommended, ...others].map((x) => (
                        <Btn key={x.id} primary={recommended.includes(x)} busy={act.saving} icon={<Play size={15} aria-hidden />} onClick={() => start(x.id)}>{x.name}</Btn>
                      ))}
                    </div>
                  )}
                  {recommended.length > 0 && <p className="mt-2 text-xs text-muted">{t('強調表示はこの区画の定期点検に使われているチェックリストです。', 'Highlighted checklists are the ones scheduled for this zone.')}</p>}
                </Card>
              )}
              <Card title={<span className="flex items-center gap-2">{t('未解決の是正・改善', 'Open improvements')}<Badge tone={z.openCount > 0 ? 'warn' : 'ok'}>{z.openCount}</Badge></span>} bodyClass="p-0" actions={<A to={`/improvements?view=list&zoneId=${z.id}`} className="btn btn-sm">{t('すべて', 'All')}</A>}>
                <QueryView q={imps} rows={2}>
                  {(l) => l.data.length === 0 ? <Empty title={t('未解決はありません', 'Nothing open')} /> : (
                    <ul className="divide-y divide-line text-sm">
                      {l.data.map((r) => (
                        <li key={r.id}><A to={`/improvements/${r.id}`} className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 hover:bg-panel2"><span className="min-w-0 flex-1 truncate">#{r.seq} {r.title}</span>{r.overdue && <OverdueBadge />}<StatusBadge status={r.status} /></A></li>
                      ))}
                    </ul>
                  )}
                </QueryView>
              </Card>
              <Card title={t('最近の点検', 'Recent inspections')} bodyClass="p-0">
                <QueryView q={insps} rows={2}>
                  {(l) => l.data.length === 0 ? <Empty title={t('点検の記録はまだありません', 'No inspection recorded yet')} hint={t('「未点検」は「正常」とは別の状態として表示されます。', '“Not inspected” is shown as its own state, never as OK.')} /> : (
                    <ul className="divide-y divide-line text-sm">
                      {l.data.map((s) => (
                        <li key={s.id}><A to={`/inspections/${s.id}`} className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 hover:bg-panel2"><span className="min-w-0 flex-1 truncate">{s.templateName}</span><span className="text-xs text-muted">{fmtDateTime(s.submittedAt, locale, me.org.timezone)}</span>{(s.summary.ng ?? 0) > 0 ? <Badge tone="danger">NG {s.summary.ng}</Badge> : <Badge tone="ok">OK</Badge>}</A></li>
                      ))}
                    </ul>
                  )}
                </QueryView>
              </Card>
              <InventoryPanel zoneId={id} staff={can.manageWork(actor)} />
              {d.children.length > 0 && (
                <Card title={t('この区画の設備', 'Equipment in this zone')} bodyClass="p-0">
                  <ul className="divide-y divide-line text-sm">{d.children.map((c) => <li key={c.id}><A to={`/zones/${c.id}`} className="flex min-h-11 items-center gap-2 px-4 py-2 hover:bg-panel2"><span className="font-bold">{c.code}</span>{c.name}</A></li>)}</ul>
                </Card>
              )}
              <QrCard zoneId={id} />
            </div>
            <p className="text-xs text-muted">{t('今日', 'Today')}: {fmtDay(me.today, locale, { weekday: true })}</p>
          </div>
        );
      }}
    </QueryView>
  );
}

/** Landing point of a scanned QR label (`/q/{code}` → here): resolves the public code after login. */
export function QrResolveScreen({ code }: { code: string }) {
  const { port } = useApp();
  const { t } = usePrefs();
  const route = useRoute();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    port.call('zones.byQr', { code }).then((z) => route.go(`/zones/${z.id}`, { replace: true }), () => setFailed(true));
  }, [port, code, route]);
  return failed ? <Empty title={t('このQRコードの区画が見つかりません', 'No zone matches this QR code')} hint={t('区画が無効化されたか、閲覧権限がない可能性があります。', 'The zone may be inactive, or you may not have access.')} action={<A to="/tasks" className="btn btn-sm">{t('作業・点検へ', 'Go to tasks')}</A>} /> : <p className="p-4 text-sm text-muted" role="status">{t('区画を開いています…', 'Opening the zone…')}</p>;
}
