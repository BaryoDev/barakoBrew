/** Pure helpers behind the Overview stat cards. No requests are made here. */

export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export function greeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** "Monday, 6 November", the way the design writes the date under the tenant name. */
export function todayLabel(date: Date): string {
  return date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** `ana_reyes` reads as Ana, `rosa` as Rosa. Empty when there is nothing to call someone. */
export function firstName(username: string | undefined): string {
  const first = (username ?? '').split(/[^A-Za-z0-9]+/).find(Boolean) ?? '';
  return first ? first[0].toUpperCase() + first.slice(1) : '';
}

/** The newest rows of a list with its real total, for the cards that still read a list. */
export interface Sample {
  rows: readonly { createdAt: string }[];
  totalItems: number;
  hasNextPage: boolean;
}

export interface Change {
  text: string;
  direction: 'up' | 'down' | 'flat';
}

/** Below this many rows in the earlier window a percentage swings too hard to mean anything. */
const SMALL_WINDOW = 10;

/**
 * What a count route takes to name the last `range` days. Core takes `range` as 24h, 7d or 30d and
 * stops there, so 90 days goes as a `from` and a `to` exactly 90 days apart. Core accepts a window
 * of up to 90 days (it refuses one longer, CountWindow.Resolve) and never compares it with its own
 * clock, so a browser clock that is a little off moves the window and cannot make core refuse it.
 * GET /api/workflow-runs and GET /api/contents/counts read the window the same way.
 */
export function windowParams(range: Range, now = Date.now()): Record<string, string> {
  if (range === 90) return { from: new Date(now - 90 * DAY_MS).toISOString(), to: new Date(now).toISOString() };
  return { range: `${range}d` };
}

/**
 * The wording for two counts over windows of the same length, the later one first. The windows are
 * the caller's to get right: this only says how the second reads against the first.
 */
export function changeBetween(current: number, previous: number): Change {
  if (current === previous) return { text: 'No change', direction: 'flat' };
  if (previous === 0) return { text: `${current} new`, direction: 'up' };
  if (previous <= SMALL_WINDOW) {
    const gap = Math.abs(current - previous);
    return current > previous
      ? { text: `${gap} more`, direction: 'up' }
      : { text: `${gap} fewer`, direction: 'down' };
  }
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { text: 'No change', direction: 'flat' };
  return percent > 0
    ? { text: `+${percent}% vs prior`, direction: 'up' }
    : { text: `−${Math.abs(percent)}% vs prior`, direction: 'down' };
}

/**
 * Whether no run created from `since` on has been removed by the retention sweep. `retainedFrom` is
 * the time core sends for a kind of run: what finished before it is gone, and null means nothing is
 * removed. A time that cannot be read counts as not kept.
 */
export function keptSince(retainedFrom: string | null | undefined, since: number): boolean {
  if (retainedFrom == null) return true;
  const at = Date.parse(retainedFrom);
  return Number.isFinite(at) && at <= since;
}

/** Days a bar of the sparkline covers for each range: 7 bars of one day, 10 of three, 15 of six. */
export const BAR_DAYS: Record<Range, number> = { 7: 1, 30: 3, 90: 6 };

/**
 * Core's buckets as bars that each hold the same number of them, oldest first, so a flat series
 * draws flat bars. If the buckets do not divide evenly, the oldest few that do not fill a bar are
 * dropped: they are the edge of the range, and a short bar there would read as a drop.
 */
export function binBuckets(buckets: readonly number[], perBar = 1): number[] {
  const whole = Math.floor(buckets.length / perBar) * perBar;
  const used = buckets.slice(buckets.length - whole);
  return Array.from({ length: whole / perBar }, (_, i) =>
    used.slice(i * perBar, (i + 1) * perBar).reduce((sum, n) => sum + n, 0),
  );
}

export type Tone = 'ok' | 'warn' | 'bad';

export interface Verdict {
  text: string;
  tone: Tone | 'unknown';
}

/**
 * The line when core did not answer (no route, not allowed, or an error). The console does not
 * judge the site itself, so it says it does not know.
 */
export const VERDICT_UNKNOWN: Verdict = { text: 'Status unknown', tone: 'unknown' };

/**
 * The sentence under the greeting from what GET /api/overview said. The dot colour is the server's
 * `verdict` and the lead words are its `headline`; this adds only the count of items. Nothing is
 * judged here, so the console and any other client read the same severity. `needs` is the number of
 * rows Needs you shows, so the line and the list cannot disagree.
 */
export function verdictFromCore(core: { verdict: Tone; headline: string; health?: unknown }, needs: number): Verdict {
  // Without a health strip (a caller who may not view monitoring) nothing says the site is up or
  // what the headline covers, so only what is waiting is said.
  const seen = core.health != null;
  if (needs === 0) {
    return {
      text: !seen ? 'Nothing is waiting on you.' : core.verdict === 'ok' ? 'Your site is up and nothing is waiting on you.' : `${core.headline}. Nothing is waiting on you.`,
      tone: core.verdict,
    };
  }
  const waiting = `${needs} ${needs === 1 ? 'thing needs' : 'things need'} you.`;
  return { text: seen ? `${core.headline}. ${waiting}` : waiting, tone: core.verdict };
}

/** "running a workflow" when any of these runs is Running or Pending, else "idle". */
export function runnerState(rows: readonly { status?: unknown }[]): 'running a workflow' | 'idle' {
  return rows.some((row) => row.status === 'Running' || row.status === 'Pending') ? 'running a workflow' : 'idle';
}

/** The pill at the head of the system strip: how many items are off, or that none are. */
export function systemVerdict(tones: readonly (Tone | 'none')[]): { text: string; tone: Tone } {
  const off = tones.filter((tone) => tone === 'warn' || tone === 'bad').length;
  if (off === 0) return { text: 'All systems normal', tone: 'ok' };
  return { text: `${off} ${off === 1 ? 'warning' : 'warnings'}`, tone: tones.includes('bad') ? 'bad' : 'warn' };
}

/** "00:00:00.0040000" (a .NET TimeSpan) as milliseconds, or null when it does not read as one. */
export function durationMs(value: string | undefined): number | null {
  const match = /^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(value ?? '');
  if (!match) return null;
  const [, days = '0', h, m, s, fraction = '0'] = match;
  const seconds = ((Number(days) * 24 + Number(h)) * 60 + Number(m)) * 60 + Number(s);
  return Math.round(seconds * 1000 + Number(`0.${fraction}`) * 1000);
}
