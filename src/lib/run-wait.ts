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

// Control characters, and the characters that reorder or hide text, which a third party's wait text
// could use to make a line read as something else.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]+/g;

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
 * The facts to show for a wait, in order: what it waits for, its kind, what it expects, until when,
 * since when and, once it ended, how and when and any answer. A member that is missing, null or not a
 * date adds no fact, so there is never an "Invalid Date" or an empty row.
 *
 * A deadline already behind the clock on a wait that has not ended says "deadline passed": the runner
 * has not claimed the run yet. That is not a failure and the words do not say so. `now` is a
 * parameter so a test does not depend on the clock.
 */
export function waitFacts(wait: RunWait | null | undefined, now: Date = new Date()): WaitFact[] {
  if (!wait || typeof wait !== 'object') return [];

  const facts: WaitFact[] = [];
  const kind = waitText(wait.kind);
  const description = waitText(wait.description);

  if (description ?? kind) facts.push({ label: 'Waiting for', value: (description ?? kind) as string, prose: description !== null });
  if (description && kind) facts.push({ label: 'Kind', value: kind });

  const expect = waitText(wait.expect);
  if (expect) facts.push({ label: 'Expects', value: expect });

  const ended = !!wait.resumedBy || !!validDate(wait.resumedAt);
  const deadline = validDate(wait.deadline);
  if (deadline) {
    const left = deadline.getTime() - now.getTime();
    const moment = momentLabel(wait.deadline as string, now);
    const note = ended ? '' : left > 0 ? `, ${untilWords(left)}` : ', deadline passed';
    facts.push({ label: 'Until', value: `${moment}${note}`, title: exactTime(wait.deadline as string) });
  }

  const parked = validDate(wait.parkedAt);
  if (parked) facts.push({ label: 'Waiting since', value: momentLabel(wait.parkedAt as string, now), title: exactTime(wait.parkedAt as string) });

  const by = waitText(wait.resumedBy);
  if (by) facts.push({ label: 'How it ended', value: ENDED_BY[by] ?? by, prose: by in ENDED_BY });

  const resumed = validDate(wait.resumedAt);
  if (resumed) facts.push({ label: 'Ended at', value: momentLabel(wait.resumedAt as string, now), title: exactTime(wait.resumedAt as string) });

  const answer = waitText(wait.answer);
  if (answer) facts.push({ label: 'Answer', value: answer });

  return facts;
}
