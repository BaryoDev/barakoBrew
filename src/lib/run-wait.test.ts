import { describe, expect, it } from 'vitest';
import { WAIT_TEXT_LIMIT, waitFacts, waitText } from './run-wait';
import { endedWaitBody, waitBody } from '@/test/parked-run-fixture';

const NOW = new Date('2026-12-12T12:00:00');
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

const byLabel = (facts: ReturnType<typeof waitFacts>) => Object.fromEntries(facts.map((fact) => [fact.label, fact]));

describe('the facts of a wait', () => {
  it('labels what it waits for, until when and since when', () => {
    const facts = waitFacts(waitBody({ deadline: at(3), parkedAt: at(-1) }, NOW.getTime()), NOW);

    expect(facts.length).toBeGreaterThan(0);
    const by = byLabel(facts);
    expect(by['Waiting for'].value).toBe("the entry to reach the state 'Published'");
    expect(by['Expects'].value).toBe('Published');
    expect(by['Until'].value).toBe('Today 15:00, in 3h');
    expect(by['Until'].title).toBeTruthy();
    expect(by['Waiting since'].value).toBe('Today 11:00');
    expect(facts.map((fact) => fact.label)).toEqual(['Waiting for', 'Kind', 'Expects', 'Until', 'Waiting since']);
  });

  it('shows the kind as a machine value and the description as prose', () => {
    const by = byLabel(waitFacts(waitBody({ kind: 'Acme.Shipment' }), NOW));

    expect(by['Kind']).toMatchObject({ value: 'Acme.Shipment' });
    expect(by['Kind'].prose).toBeFalsy();
    expect(by['Waiting for'].prose).toBe(true);
  });

  it('leaves Expects out when core sends none', () => {
    const facts = waitFacts(waitBody({ expect: null }), NOW);

    expect(facts.length).toBeGreaterThan(0);
    expect(facts.map((fact) => fact.label)).not.toContain('Expects');
  });

  it('an ended wait says how it ended', () => {
    const met = byLabel(waitFacts(endedWaitBody({ resumedAt: at(-0.5) }), NOW));
    expect(met['How it ended'].value).toBe('Condition met');
    expect(met['Ended at'].value).toBe('Today 11:30');

    const late = byLabel(waitFacts(endedWaitBody({ resumedBy: 'TimedOut' }), NOW));
    expect(late['How it ended'].value).toBe('Timed out');
  });

  it('a wait that ended does not say its deadline passed, even when it did', () => {
    const facts = waitFacts(endedWaitBody({ deadline: at(-2) }), NOW);

    expect(facts.length).toBeGreaterThan(0);
    expect(byLabel(facts)['Until'].value).toBe('Today 10:00');
  });

  it('a deadline that has passed on a still waiting run says the deadline passed and does not say failed', () => {
    const facts = waitFacts(waitBody({ deadline: at(-2) }), NOW);

    const until = byLabel(facts)['Until'].value;
    expect(until).toBe('Today 10:00, deadline passed');
    expect(facts.map((fact) => fact.value).join(' ')).not.toMatch(/fail|overdue/i);
  });

  it('puts a deadline in days, minutes or under a minute in words', () => {
    expect(byLabel(waitFacts(waitBody({ deadline: at(50) }), NOW))['Until'].value).toMatch(/, in 2 days$/);
    expect(byLabel(waitFacts(waitBody({ deadline: at(24) }), NOW))['Until'].value).toMatch(/, in 1 day$/);
    expect(byLabel(waitFacts(waitBody({ deadline: at(0.25) }), NOW))['Until'].value).toMatch(/, in 15 min$/);
    expect(byLabel(waitFacts(waitBody({ deadline: new Date(NOW.getTime() + 30_000).toISOString() }), NOW))['Until'].value).toMatch(
      /, in under a minute$/,
    );
  });

  it('a null or invalid date adds no fact and prints no Invalid Date', () => {
    const none = waitFacts(waitBody({ deadline: null, parkedAt: null }), NOW);
    expect(none.length).toBeGreaterThan(0);
    expect(none.map((fact) => fact.label)).not.toContain('Until');
    expect(none.map((fact) => fact.label)).not.toContain('Waiting since');

    const bad = waitFacts(waitBody({ deadline: 'next tuesday', parkedAt: '', resumedAt: 'x', resumedBy: null }), NOW);
    expect(bad.length).toBeGreaterThan(0);
    expect(bad.map((fact) => fact.label)).toEqual(['Waiting for', 'Kind', 'Expects']);
    expect(JSON.stringify(bad)).not.toMatch(/Invalid|NaN/);
  });

  it('a wait with nothing in it, or no wait at all, gives no facts', () => {
    expect(waitFacts(null, NOW)).toEqual([]);
    expect(waitFacts(undefined, NOW)).toEqual([]);
    expect(waitFacts({}, NOW)).toEqual([]);
  });

  it('with no description, the kind says what it waits for', () => {
    const facts = waitFacts({ kind: 'Acme.Shipment' }, NOW);

    expect(facts).toEqual([{ label: 'Waiting for', value: 'Acme.Shipment', prose: false }]);
  });

  it('a description is shown as text and cut at 300 characters', () => {
    const long = 'x'.repeat(WAIT_TEXT_LIMIT + 50);
    const value = byLabel(waitFacts(waitBody({ description: long }), NOW))['Waiting for'].value;

    expect(value).toBe(`${'x'.repeat(WAIT_TEXT_LIMIT)}...`);

    const markup = byLabel(waitFacts(waitBody({ description: '<img src=x onerror=alert(1)> <a href="javascript:1">go</a>' }), NOW));
    expect(markup['Waiting for'].value).toBe('<img src=x onerror=alert(1)> <a href="javascript:1">go</a>');
  });

  it('a Decision answer is shown as the option id', () => {
    const facts = waitFacts(endedWaitBody({ kind: 'Decision', answer: 'approve' }), NOW);

    expect(byLabel(facts)['Answer'].value).toBe('approve');
  });

  it('an open wait has no answer fact', () => {
    expect(waitFacts(waitBody(), NOW).map((fact) => fact.label)).not.toContain('Answer');
  });

  it('a resumedBy it does not know is shown as its own text', () => {
    expect(byLabel(waitFacts(endedWaitBody({ resumedBy: 'Escalated' as 'TimedOut' }), NOW))['How it ended'].value).toBe('Escalated');
  });
});

describe('wait text', () => {
  it('turns control characters, line breaks and direction overrides into single spaces', () => {
    expect(waitText('a\u0000b\nc‮d\t\te')).toBe('a b c d e');
  });

  it('is null for nothing, blank text or a value that is not text', () => {
    expect(waitText(null)).toBeNull();
    expect(waitText(undefined)).toBeNull();
    expect(waitText('  \n ')).toBeNull();
    expect(waitText(42 as unknown as string)).toBeNull();
  });

  it('cuts by character, not in the middle of a pair', () => {
    const text = waitText('😀'.repeat(WAIT_TEXT_LIMIT + 1));

    expect(text).toBe(`${'😀'.repeat(WAIT_TEXT_LIMIT)}...`);
  });
});
