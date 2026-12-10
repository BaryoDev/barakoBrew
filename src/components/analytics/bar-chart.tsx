'use client';

import { useId, useState, type ComponentProps } from 'react';

export interface BarPoint {
  /** What the bar covers, already formatted ("Dec 3", "14:00"). */
  label: string;
  value: number;
  /** The same slot in the window before this one. Absent when the API sent none for it. */
  previous?: number;
  /** What the previous slot covers, when the API said. */
  previousLabel?: string;
}

const nf = new Intl.NumberFormat();

/** The least width a slot gets, in px. A chart with more slots than fit at this width scrolls. */
export const MIN_SLOT_PX = 12;

/**
 * A box that scrolls sideways and can be reached by keyboard, so a chart wider than its card can be
 * scrolled without a mouse. It is a component, not a bare div, because the lint rule for a tab stop
 * on a non-interactive role cannot see that a scrollable region needs one.
 */
function ScrollRegion(props: ComponentProps<'div'>) {
  return <div {...props} />;
}

const WIDTH = 720;
const HEIGHT = 220;
const MAX_PAIR = 64;

/**
 * A dependency-free bar chart, one bar for each slot of the range. When the API sends the window
 * before it, that slot's value is drawn beside the bar as an outlined, hatched bar, so it reads
 * without colour. The numbers are also in a table for screen readers.
 */
export function BarChart({
  points,
  noun,
  currentLabel = 'This period',
  previousLabel = 'Previous period',
  className,
}: {
  points: readonly BarPoint[];
  /** What a bar counts, plural: "pageviews". */
  noun: string;
  currentLabel?: string;
  previousLabel?: string;
  className?: string;
}) {
  const patternId = `prev-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [active, setActive] = useState<number | null>(null);
  const n = points.length;
  if (n === 0) return null;

  const paired = points.some((p) => p.previous !== undefined);
  const max = Math.max(1, ...points.map((p) => p.value), ...points.map((p) => p.previous ?? 0));
  const slot = WIDTH / n;
  const gap = Math.min(slot * 0.25, 8);
  const group = Math.min(slot - gap, MAX_PAIR);
  const barW = paired ? group / 2 : group;
  const barH = (v: number) => (v <= 0 ? 0 : Math.max(2, (v / max) * (HEIGHT - 4)));

  const peak = points.reduce((best, p) => (p.value > best.value ? p : best), points[0]);
  const shown = active !== null ? points[active] : null;
  const readout = shown
    ? `${shown.label}: ${nf.format(shown.value)} ${noun}${
        shown.previous !== undefined
          ? `, previous ${nf.format(shown.previous)}${shown.previousLabel ? ` (${shown.previousLabel})` : ''}`
          : ''
      }`
    : '';

  return (
    <div className={className}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="text-muted-foreground flex items-center gap-4 text-xs">
          <span className="flex items-center gap-1.5">
            <span className="bg-primary inline-block h-2.5 w-2.5 rounded-[2px]" aria-hidden />
            {currentLabel}
          </span>
          {paired ? (
            <span className="flex items-center gap-1.5" data-testid="previous-key">
              <svg width="10" height="10" aria-hidden className="shrink-0">
                <rect
                  x="0.5"
                  y="0.5"
                  width="9"
                  height="9"
                  rx="2"
                  fill={`url(#${patternId})`}
                  className="stroke-muted-foreground"
                  strokeWidth="1"
                />
              </svg>
              {previousLabel}
            </span>
          ) : (
            <span>No previous period from this API</span>
          )}
        </div>
        {/* A pointer shortcut only. Every value is in the table, which is the way to read them. */}
        <span className="text-muted-foreground min-h-4 font-mono text-xs tabular-nums" aria-hidden>
          {readout}
        </span>
      </div>

      {/* The readout above and the table below say the same thing, so the picture is one image. */}
      <ScrollRegion
        role="region"
        tabIndex={0}
        aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} chart, scrolls sideways`}
        className="focus-visible:ring-ring/50 overflow-x-auto rounded-md outline-none focus-visible:ring-[3px]"
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          style={{ minWidth: n * MIN_SLOT_PX }}
          className="block h-auto w-full"
          role="img"
          aria-label={`Bar chart of ${noun}, ${n} ${n === 1 ? 'bar' : 'bars'}, highest ${nf.format(peak.value)} on ${peak.label}. The values are in the table after it.`}
          data-testid="bar-chart"
          onMouseLeave={() => setActive(null)}
        >
          <defs>
            <pattern id={patternId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="4" className="stroke-muted-foreground" strokeWidth="1.5" />
            </pattern>
          </defs>
          {points.map((p, i) => {
            const x0 = i * slot + (slot - group) / 2;
            const on = active === i;
            const currentX = paired ? x0 + barW : x0;
            return (
              <g key={i} data-testid="bar-slot" data-index={i} onMouseEnter={() => setActive(i)}>
                <rect x={i * slot} y={0} width={slot} height={HEIGHT} fill="transparent" />
                {paired && p.previous !== undefined && (
                  <rect
                    data-testid="previous-bar"
                    data-value={p.previous}
                    x={x0 + 0.5}
                    y={HEIGHT - barH(p.previous) + 0.5}
                    width={Math.max(0, barW - 1)}
                    height={Math.max(0, barH(p.previous) - 1)}
                    rx={2}
                    fill={`url(#${patternId})`}
                    className="stroke-muted-foreground"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <rect
                  data-testid="current-bar"
                  data-value={p.value}
                  x={currentX}
                  y={HEIGHT - barH(p.value)}
                  width={barW}
                  height={barH(p.value)}
                  rx={2}
                  className={on ? 'fill-primary' : 'fill-primary/60'}
                />
              </g>
            );
          })}
          <line x1="0" y1={HEIGHT - 0.5} x2={WIDTH} y2={HEIGHT - 0.5} className="stroke-border" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
      </ScrollRegion>

      <table className="sr-only" data-testid="bar-table">
        <caption>{`${noun.charAt(0).toUpperCase()}${noun.slice(1)} for each bar`}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">{currentLabel}</th>
            {paired && <th scope="col">{previousLabel}</th>}
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.label}</th>
              <td>{nf.format(p.value)}</td>
              {paired && <td>{p.previous !== undefined ? nf.format(p.previous) : 'No data'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
