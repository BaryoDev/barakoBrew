import type { WorkflowAction, WorkflowActionMetadata, WorkflowCompensation } from '@/types/workflow';
import { withoutBlankOptional } from '@/lib/workflow-parameters';

/**
 * Outputs an action keeps, and how a later parameter reads them as `{{actions.N.name}}`.
 *
 * The server owns these rules and answers a save that breaks them with a 400. What is here only
 * flags the same mistakes before the save, with the same limits (barakoCMS ActionOutputs.cs and
 * WorkflowSchemaValidator.cs, contract 8), so a console that says yes can still be told no.
 */

/** The first contract that carries `capture` and `compensate` on a workflow action. */
export const OUTPUTS_CONTRACT = 8;

/** How many outputs one action keeps. */
export const MAX_CAPTURED = 20;

/** The longest output name. */
export const MAX_CAPTURE_NAME = 64;

/** Letters, digits and underscores, as the API says. Case matters, so `Total` and `total` differ. */
const CAPTURE_NAME = /^[A-Za-z0-9_]{1,64}$/;

/** The API's own words for each refusal, so a message here reads like the one a save would give. */
export const NAME_MESSAGE = `An output name is letters, digits and underscores, at most ${MAX_CAPTURE_NAME} characters`;
export const FULL_MESSAGE = `An action keeps at most ${MAX_CAPTURED} outputs`;

/** Why `name` cannot be added to `capture`, or null when it can. The name is taken as typed. */
export function captureProblem(name: string, capture: readonly string[]): string | null {
    if (!CAPTURE_NAME.test(name)) return NAME_MESSAGE;
    if (capture.includes(name)) return `'${name}' is listed twice`;
    if (capture.length >= MAX_CAPTURED) return FULL_MESSAGE;
    return null;
}

/** The text a parameter holds to read output `name` of the action at `ordinal`, counted from zero. */
export function outputToken(ordinal: number, name: string): string {
    return `{{actions.${ordinal}.${name}}}`;
}

/**
 * Whether the API reads `{{actions.N.name}}` in this parameter. It leaves a Conditional's condition
 * and branches, a Publish payload, an Email template and a Query's slug to the action, which sends
 * a reference there as written, so no picker is offered for them. A module's own action can name
 * more such parameters and the console cannot know them, so the API warns on save.
 */
export function readsOutputs(actionType: string, parameter: string): boolean {
    const own: Record<string, readonly string[]> = {
        Conditional: ['condition', 'thenactions', 'elseactions'],
        Publish: ['payload'],
        Email: ['template'],
        Query: ['query'],
    };
    return !own[actionType]?.includes(parameter.toLowerCase());
}

/** One output a parameter may read. */
export interface OfferedOutput {
    ordinal: number;
    name: string;
    token: string;
}

/**
 * What an input may read, from the captured names of the actions before it. A compensation also
 * reads the action it undoes, which has run by then, so it passes `includeSelf`.
 */
export function offeredOutputs(
    actions: readonly Pick<WorkflowAction, 'capture'>[],
    index: number,
    includeSelf = false
): OfferedOutput[] {
    const last = includeSelf ? index : index - 1;
    return actions.slice(0, last + 1).flatMap((action, ordinal) =>
        (action.capture ?? []).map((name) => ({ ordinal, name, token: outputToken(ordinal, name) }))
    );
}

/** `token` put into `value` over the selection, or on the end when the input gives no caret. */
export function insertToken(
    value: string,
    token: string,
    start: number | null,
    end: number | null
): { value: string; caret: number } {
    if (start === null || end === null) return { value: value + token, caret: value.length + token.length };
    const from = Math.min(start, end);
    const to = Math.max(start, end);
    return { value: value.slice(0, from) + token + value.slice(to), caret: from + token.length };
}

/** Every `{{actions.N.name}}` a template holds, as the API reads them. */
export function referencesIn(template: string): { ordinal: number; name: string }[] {
    const reference = /\{\{\s*actions\.([0-9]{1,4})\.([A-Za-z0-9_]{1,64})\s*\}\}/g;
    return [...template.matchAll(reference)].map((m) => ({ ordinal: Number(m[1]), name: m[2] }));
}

/** A parameter that reads an action whose position a change moves or removes. */
export interface AffectedReader {
    /** Position of the reading action, from zero. */
    action: number;
    /** True when the text is in the action's undo. */
    undo: boolean;
    token: string;
}

/**
 * The readers a change would leave pointing at the wrong action, or at none.
 *
 * `moved` says where the action now at old position `i` ends up, or null when it is removed. A
 * reader is affected when it reads an action whose position changes, because the text keeps its
 * number. Only actions after the first one that changes are read, since nothing before it moves.
 * The text itself is never rewritten.
 */
export function affectedReaders(
    actions: readonly WorkflowAction[],
    moved: (position: number) => number | null
): AffectedReader[] {
    const found: AffectedReader[] = [];
    actions.forEach((action, position) => {
        if (moved(position) === null) return;
        const sets: [Record<string, string> | undefined, boolean][] = [
            [action.parameters, false],
            [action.compensate?.parameters, true],
        ];
        for (const [parameters, undo] of sets) {
            for (const value of Object.values(parameters ?? {})) {
                for (const { ordinal, name } of referencesIn(value)) {
                    if (moved(ordinal) !== ordinal) found.push({ action: position, undo, token: outputToken(ordinal, name) });
                }
            }
        }
    });
    return found;
}

/** What removing the action at `index` does to every position after it. */
export function afterRemoving(index: number): (position: number) => number | null {
    return (position) => (position < index ? position : position === index ? null : position - 1);
}

/** The readers of the actions after `index` that removing it would leave wrong. */
export function readersAfterRemoving(actions: readonly WorkflowAction[], index: number): AffectedReader[] {
    return affectedReaders(actions, afterRemoving(index)).filter((reader) => reader.action > index);
}

/** One line for a dialog: which action reads what. */
export function describeReaders(readers: readonly AffectedReader[]): string {
    return readers
        .map((r) => `action ${r.action + 1}${r.undo ? ' (undo)' : ''} reads ${r.token}`)
        .join('; ');
}

/**
 * The action as the save sends it. An API before contract 8 gets neither field, so a save is the
 * body it was before. Otherwise an empty capture is left off, and an undo is sent with its blank
 * optional parameters dropped (a blank credential is how the API is told to clear it, so a kept
 * one is never sent) and without the read only `secretSet`. A removed undo stays as `null`.
 */
export function withOutputFields(
    action: WorkflowAction,
    undoMeta: WorkflowActionMetadata | undefined,
    supported: boolean
): WorkflowAction {
    const { capture, compensate, ...rest } = action;
    if (!supported) return rest;
    const sent: WorkflowAction = { ...rest };
    if (capture && capture.length > 0) sent.capture = capture;
    if (compensate === null) sent.compensate = null;
    else if (compensate) sent.compensate = sentUndo(compensate, undoMeta);
    return sent;
}

function sentUndo(undo: WorkflowCompensation, meta: WorkflowActionMetadata | undefined): WorkflowCompensation {
    return { type: undo.type, parameters: withoutBlankOptional(undo.parameters, meta) };
}
