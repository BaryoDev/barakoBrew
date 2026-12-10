import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

type Row = { x: string; y: number };

const rows: Record<string, Row[]> = {
  device: [{ x: 'mobile', y: 9 }, { x: 'smart-fridge', y: 1 }],
  browser: [{ x: 'chrome', y: 7 }, { x: 'netscape-navigator', y: 1 }],
  os: [{ x: 'Windows 10', y: 5 }],
  path: [{ x: '/', y: 4 }, { x: '/menu', y: 6 }, { x: '/events', y: 3 }],
  referrer: [],
  country: [{ x: 'US', y: 3 }, { x: 'PH', y: 1 }],
};

const stat = (value: number, previous = 0) => ({ value, previous });

let summary: unknown;
let series: {
  unit: string;
  pageviews: Row[];
  sessions: Row[];
  previous?: { from: string; to: string; pageviews: Row[]; sessions: Row[] };
};
let seriesRanges: string[] = [];

vi.mock('@/hooks/use-analytics', () => ({
  useAnalyticsWebsites: () => ({
    isError: false,
    isLoading: false,
    data: { configured: true, websites: [{ id: 'w1', name: 'Site', domain: 'example.com' }] },
  }),
  useAnalyticsSummary: () => ({ isLoading: false, data: summary }),
  useAnalyticsSeries: (_id: string, range: string) => {
    seriesRanges.push(range);
    return { isLoading: false, data: series };
  },
  useAnalyticsMetric: (_id: string, type: string) => ({ isLoading: false, data: rows[type] }),
  useSiteStatus: () => ({ isLoading: false, data: { installed: true } }),
}));
vi.mock('@/components/analytics/add-website-dialog', () => ({
  AddWebsiteDialog: () => React.createElement('button', { type: 'button' }, 'Add website'),
}));

const { default: AnalyticsPage } = await import('./page');

const day = (n: number) => `2026-12-0${n}`;

beforeEach(() => {
  seriesRanges = [];
  summary = {
    visitors: stat(120, 100),
    pageviews: stat(300, 400),
    visits: stat(100),
    bounces: stat(40),
    totalTime: stat(6000),
  };
  series = {
    unit: 'day',
    pageviews: [{ x: day(1), y: 3 }, { x: day(2), y: 5 }, { x: day(3), y: 8 }],
    sessions: [],
    previous: {
      from: '2026-11-28',
      to: '2026-11-30',
      pageviews: [{ x: '2026-11-28', y: 2 }, { x: '2026-11-29', y: 9 }],
      sessions: [],
    },
  };
});

function card(title: string): HTMLElement {
  const el = screen.getByText(title).closest('[data-slot="card"]');
  expect(el).not.toBeNull();
  return el as HTMLElement;
}

describe('the analytics page', () => {
  it('draws glyphs on the Devices card and monograms on the Browsers and OS cards', () => {
    render(React.createElement(AnalyticsPage));
    const glyphs = screen.getAllByTestId('device-glyph');
    expect(glyphs).toHaveLength(2);
    expect(glyphs.map((g) => g.getAttribute('data-device'))).toEqual(['mobile', 'unknown']);
    const monograms = screen.getAllByTestId('monogram');
    expect(monograms).toHaveLength(3);
    expect(monograms.map((m) => m.getAttribute('data-letter'))).toEqual(['W', 'C', '?']);
  });

  it('lists the stats as Visitors, Page views, Bounce rate, Avg. visit with their figures', () => {
    render(React.createElement(AnalyticsPage));
    const cards = Array.from(screen.getByTestId('stats').querySelectorAll('[data-slot="card"]'));
    expect(cards).toHaveLength(4);
    const read = cards.map((c) => [
      c.querySelector('[data-slot="card-title"]')?.textContent,
      c.querySelector('p')?.textContent,
    ]);
    expect(read).toEqual([
      ['Visitors', '120'],
      ['Page views', '300'],
      ['Bounce rate', '40%'],
      ['Avg. visit', '1m 0s'],
    ]);
  });

  it('keeps the change against the previous period on the stats that have one, with an arrow as well as a colour', () => {
    render(React.createElement(AnalyticsPage));
    expect(screen.getByText('▲ 20% vs previous')).toBeInTheDocument();
    expect(screen.getByText('▼ 25% vs previous')).toBeInTheDocument();
  });

  it('offers 24 hours, 7 days, 30 days and 90 days, and Add website', () => {
    render(React.createElement(AnalyticsPage));
    const options = screen.getAllByRole('radio');
    expect(options.map((o) => o.textContent)).toEqual(['24 hours', '7 days', '30 days', '90 days']);
    expect(screen.getByRole('radio', { name: '7 days' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Add website' })).toBeInTheDocument();
  });

  it('asks for the last 24 hours when 24 hours is picked', () => {
    render(React.createElement(AnalyticsPage));
    expect(seriesRanges.at(-1)).toBe('7d');
    fireEvent.click(screen.getByRole('radio', { name: '24 hours' }));
    expect(seriesRanges.at(-1)).toBe('24h');
  });

  it('keeps all six breakdown cards', () => {
    render(React.createElement(AnalyticsPage));
    for (const title of ['Top pages', 'Referrers', 'Countries', 'Devices', 'Operating systems', 'Browsers']) {
      expect(card(title)).toBeInTheDocument();
    }
    expect(within(card('Referrers')).getByText('Direct visits only')).toBeInTheDocument();
  });

  it('shows each count with its percentage, and a card adds up to 100', () => {
    render(React.createElement(AnalyticsPage));
    const read = (title: string) =>
      within(card(title))
        .getAllByTestId('metric-row')
        .map((r) => [
          within(r).getByTestId('metric-count').textContent,
          within(r).getByTestId('metric-share').textContent,
        ]);
    expect(read('Top pages')).toEqual([['4', '31%'], ['6', '46%'], ['3', '23%']]);
    expect(read('Countries')).toEqual([['3', '75%'], ['1', '25%']]);
    expect(read('Browsers')).toEqual([['7', '88%'], ['1', '12%']]);
    expect(read('Operating systems')).toEqual([['5', '100%']]);
    for (const title of ['Top pages', 'Countries', 'Devices', 'Operating systems', 'Browsers']) {
      const shares = within(card(title))
        .getAllByTestId('metric-share')
        .map((s) => parseInt(s.textContent ?? '', 10));
      expect(shares.length).toBeGreaterThan(0);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  it('draws one current bar for each point, scaled to the biggest value', () => {
    render(React.createElement(AnalyticsPage));
    const bars = screen.getAllByTestId('current-bar');
    expect(bars.map((b) => b.getAttribute('data-value'))).toEqual(['3', '5', '8']);
    const heights = bars.map((b) => Number(b.getAttribute('height')));
    expect(heights[2]).toBeGreaterThan(heights[1]);
    expect(heights[1]).toBeGreaterThan(heights[0]);
  });

  it('puts the previous period beside each bar that has one, and none beside a bar that has not', () => {
    render(React.createElement(AnalyticsPage));
    const slots = screen.getAllByTestId('bar-slot');
    expect(slots).toHaveLength(3);
    expect(within(slots[0]).getByTestId('previous-bar')).toHaveAttribute('data-value', '2');
    expect(within(slots[1]).getByTestId('previous-bar')).toHaveAttribute('data-value', '9');
    expect(within(slots[2]).queryByTestId('previous-bar')).toBeNull();
    expect(screen.getAllByTestId('previous-bar')).toHaveLength(2);
    expect(screen.getByTestId('previous-key')).toHaveTextContent('Previous period');
  });

  it('tells the previous bars apart by a hatch and an outline, not by colour alone', () => {
    render(React.createElement(AnalyticsPage));
    const previous = screen.getAllByTestId('previous-bar')[0];
    expect(previous.getAttribute('fill')).toMatch(/^url\(#prev-/);
    expect(previous.getAttribute('stroke-width')).toBe('1');
    const patternId = /url\(#(.+)\)/.exec(previous.getAttribute('fill') ?? '')?.[1];
    expect(document.getElementById(patternId ?? 'missing')).not.toBeNull();
    const current = screen.getAllByTestId('current-bar')[0];
    expect(current.getAttribute('fill')).toBeNull();
    expect(screen.getByTestId('previous-key').querySelector('rect')?.getAttribute('fill')).toBe(
      previous.getAttribute('fill'),
    );
  });

  it('draws no previous bars and no invented numbers when the API sends no previous period', () => {
    delete series.previous;
    render(React.createElement(AnalyticsPage));
    expect(screen.getAllByTestId('current-bar')).toHaveLength(3);
    expect(screen.queryByTestId('previous-bar')).toBeNull();
    expect(screen.queryByTestId('previous-key')).toBeNull();
    expect(screen.getByText('No previous period from this API')).toBeInTheDocument();
    expect(within(screen.getByTestId('bar-table')).queryByText('Previous period')).toBeNull();
  });

  it('gives the chart a text alternative: a label with the peak and a table of every bar', () => {
    render(React.createElement(AnalyticsPage));
    const chart = screen.getByRole('img', { name: /Bar chart of pageviews, 3 bars, highest 8 on /i });
    expect(chart).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Pageviews for each bar' });
    const body = within(table).getAllByRole('row').slice(1);
    expect(body).toHaveLength(3);
    const cells = body.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(cells).toEqual([['3', '2'], ['5', '9'], ['8', 'No data']]);
    expect(within(table).getByRole('columnheader', { name: 'Previous period' })).toBeInTheDocument();
  });

  it('says there are no visits when the series is empty', () => {
    series = { unit: 'day', pageviews: [], sessions: [] };
    render(React.createElement(AnalyticsPage));
    expect(screen.getByText('No visits in this period yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('bar-chart')).toBeNull();
  });
});
