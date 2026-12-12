import { exactTime, momentLabel } from '@/lib/relative-time';
import type { RunWait } from '@/hooks/use-workflow-runs';

/** The longest a wait's text is shown. Core caps the description at this, a module's own text may not. */
export const WAIT_TEXT_LIMIT = 300;

export interface WaitFact {
  label: string;
  value: string;
  /** The exact time, for a title beside a relative one. */
  title?: string;
  /** A human sentence. Everything else is a machine value and is set in mono (design-rules R4). */
  prose?: boolean;
}

// Control characters and format characters (Unicode Cc and Cf): the soft hyphen, the Arabic letter
// mark, zero width and direction marks and overrides, word joiner and invisible operators, the byte
// order mark, the tag characters. A third party's wait text could use them to hide or reorder text.
// The cost: a zero width joiner or non-joiner, which emoji sequences and some scripts (Persian,
// Indic) need, also becomes a space.
const UNSAFE = /[\p{Cc}\p{Cf}\u{e0000}-\u{e007f}]+/gu;

/**
 * Text from core or a module as one line of plain text: unsafe characters become a space, runs of
 * space collapse, and anything past the limit is cut. Null when nothing is left. It is returned as a
 * string for React to print, never as markup, and never goes into a link.
 */
export function waitText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const chars = Array.from(text);
  return chars.length > WAIT_TEXT_LIMIT ? `${chars.slice(0, WAIT_TEXT_LIMIT).join('')}...` : text;
}

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How far ahead a time is: "in 5 min", "in 3h", "in 2 days". Under a minute reads "in under a minute". */
function untilWords(ms: number): string {
  if (ms < MINUTE) return 'in under a minute';
  if (ms < HOUR) return `in ${Math.floor(ms / MINUTE)} min`;
  if (ms < DAY) return `in ${Math.floor(ms / HOUR)}h`;
  const days = Math.floor(ms / DAY);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}

const ENDED_BY: Record<string, string> = { ConditionMet: 'Condition met', TimedOut: 'Timed out' };

/**
 * The statuses of the thing holding a wait while it can still be waiting: an action that is Parked,
 * or a run that has not finished (it reads Running or Pending while a later action is parked).
 * Core never stores that a cancel ended the wait: a cancelled action keeps a wait with no
 * `resumedBy`, so the status of the holder has to say the wait is over.
 */
const HOLDS_OPEN = new Set(['Parked', 'Running', 'Pending']);

/**
 * Whether a wait is still open: its holder is not finished, and core has not said how or when it
 * ended. Anything else is history, and must not say "in 3h" or "deadline passed".
 */
export function waitIsOpen(wait: RunWait | null | undefined, status: string): boolean {
  if (!wait || typeof wait !== 'object') return false;
  return HOLDS_OPEN.has(status) && !wait.resumedBy && !validDate(wait.resumedAt);
}

/**
 * The facts to show for a wait, in order: what it waits for, its kind, what it expects, until when,
 * since when and, once it ended, how and when and any answer. A member that is missing, null or not a
 * date adds no fact, so there is never an "Invalid Date" or an empty row.
 *
 * `status` is the status of the run or action that holds the wait. While the wait is open (see
 * `waitIsOpen`) the deadline reads "Until", with how far off it is, or "deadline passed" once it is
 * behind the clock: the runner has not claimed the run yet, which is not a failure and the words do
 * not say so. Once it is not open, for any reason, the facts are history: "Deadline" and "Parked
 * at", with no word about the clock. `now` is a parameter so a test does not depend on the clock.
 */
export function waitFacts(wait: RunWait | null | undefined, status: string, now: Date = new Date()): WaitFact[] {
  if (!wait || typeof wait !== 'object') return [];

  const facts: WaitFact[] = [];
  const kind = waitText(wait.kind);
  const description = waitText(wait.description);

  if (description ?? kind) facts.push({ label: 'Waiting for', value: (description ?? kind) as string, prose: description !== null });
  if (description && kind) facts.push({ label: 'Kind', value: kind });

  const expect = waitText(wait.expect);
  if (expect) facts.push({ label: 'Expects', value: expect });

  const open = waitIsOpen(wait, status);
  const deadline = validDate(wait.deadline);
  if (deadline) {
    const left = deadline.getTime() - now.getTime();
    const moment = momentLabel(wait.deadline as string, now);
    const note = !open ? '' : left > 0 ? `, ${untilWords(left)}` : ', deadline passed';
    facts.push({ label: open ? 'Until' : 'Deadline', value: `${moment}${note}`, title: exactTime(wait.deadline as string) });
  }

  const parked = validDate(wait.parkedAt);
  if (parked) {
    facts.push({
      label: open ? 'Waiting since' : 'Parked at',
      value: momentLabel(wait.parkedAt as string, now),
      title: exactTime(wait.parkedAt as string),
    });
  }

  const by = waitText(wait.resumedBy);
  if (by) {
    const known = Object.hasOwn(ENDED_BY, by);
    facts.push({ label: 'How it ended', value: known ? ENDED_BY[by] : by, prose: known });
  }

  const resumed = validDate(wait.resumedAt);
  if (resumed) facts.push({ label: 'Ended at', value: momentLabel(wait.resumedAt as string, now), title: exactTime(wait.resumedAt as string) });

  const answer = waitText(wait.answer);
  if (answer) facts.push({ label: 'Answer', value: answer });

  return facts;
}
