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

/** The parameters the API resolves itself whatever the catalog says, as it fixes them in code. */
const RESOLVED_BY_THE_API: Record<string, readonly string[]> = {
    Conditional: ['condition', 'thenactions', 'elseactions'],
    Publish: ['payload'],
    Email: ['template'],
};

/** What an API before `selfResolvedParameters` is known to leave to the action, kept as the fallback. */
const FALLBACK_SELF_RESOLVED: Record<string, readonly string[]> = {
    Query: ['query'],
};

/**
 * Whether the API reads `{{actions.N.name}}` in this parameter. It leaves a Conditional's condition
 * and branches, a Publish payload and an Email template to the action, and so every parameter the
 * catalog lists in `selfResolvedParameters` (compared without regard to case, as the API does).
 * The action sends a reference there as written, so no picker is offered and no reader is counted.
 * A catalog that lists none at all is an older API, and a Query's slug stands in for it.
 */
export function readsOutputs(
    actionType: string,
    parameter: string,
    meta?: Pick<WorkflowActionMetadata, 'selfResolvedParameters'>
): boolean {
    const name = parameter.toLowerCase();
    if (RESOLVED_BY_THE_API[actionType]?.includes(name)) return false;
    const listed = meta?.selfResolvedParameters;
    if (listed) return !listed.some((p) => p.toLowerCase() === name);
    return !FALLBACK_SELF_RESOLVED[actionType]?.includes(name);
}

/** One output a parameter may read. */
export interface OfferedOutput {
    ordinal: number;
    name: string;
    token: string;
    /** The token with the action it reads, in the page's words: "Action 1, PostInvoice: {{...}}". */
    label: string;
}

/**
 * What an input may read, from the captured names of the actions before it. A compensation also
 * reads the action it undoes, which has run by then, so it passes `includeSelf`.
 */
export function offeredOutputs(
    actions: readonly (Pick<WorkflowAction, 'capture'> & { type?: string })[],
    index: number,
    includeSelf = false
): OfferedOutput[] {
    const last = includeSelf ? index : index - 1;
    return actions.slice(0, last + 1).flatMap((action, ordinal) =>
        (action.capture ?? []).map((name) => {
            const token = outputToken(ordinal, name);
            return { ordinal, name, token, label: `${actionName(ordinal, action.type)}: ${token}` };
        })
    );
}

/** The action as its heading says it: counted from one, with its kind. */
export function actionName(ordinal: number, type?: string): string {
    return type ? `Action ${ordinal + 1}, ${type}` : `Action ${ordinal + 1}`;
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
    /** Position of the action whose output is read, from zero. */
    ordinal: number;
    token: string;
}

/** Whether a parameter is one the API reads outputs in, and the page sends. Undo says it is the undo's. */
export type ScansParameter = (
    type: string,
    parameter: string,
    parameters: Record<string, string>,
    undo: boolean
) => boolean;

const SCANS_EVERYTHING: ScansParameter = () => true;

/** Every reference the actions hold, with where it sits. Only parameters `scans` accepts are read. */
function referencesHeld(actions: readonly WorkflowAction[], scans: ScansParameter): AffectedReader[] {
    const held: AffectedReader[] = [];
    actions.forEach((action, position) => {
        const sets: [string, Record<string, string> | undefined, boolean][] = [
            [action.type, action.parameters, false],
            [action.compensate?.type ?? '', action.compensate?.parameters, true],
        ];
        for (const [type, parameters, undo] of sets) {
            for (const [key, value] of Object.entries(parameters ?? {})) {
                if (!scans(type, key, parameters!, undo)) continue;
                for (const { ordinal, name } of referencesIn(value)) {
                    held.push({ action: position, undo, ordinal, token: outputToken(ordinal, name) });
                }
            }
        }
    });
    return held;
}

/**
 * The readers a change would leave pointing at the wrong action, or at none.
 *
 * `moved` says where the action now at old position `i` ends up, or null when it is removed. A
 * reader is affected when it reads an action whose position changes, because the text keeps its
 * number. The text itself is never rewritten. Parameters the API sends as written, and ones the
 * page does not send, are not read (`scans`).
 */
export function affectedReaders(
    actions: readonly WorkflowAction[],
    moved: (position: number) => number | null,
    scans: ScansParameter = SCANS_EVERYTHING
): AffectedReader[] {
    return referencesHeld(actions, scans).filter(
        (r) => moved(r.action) !== null && moved(r.ordinal) !== r.ordinal
    );
}

/** What removing the action at `index` does to every position after it. */
export function afterRemoving(index: number): (position: number) => number | null {
    return (position) => (position < index ? position : position === index ? null : position - 1);
}

/** The readers of the actions after `index` that removing it would leave wrong. */
export function readersAfterRemoving(
    actions: readonly WorkflowAction[],
    index: number,
    scans: ScansParameter = SCANS_EVERYTHING
): AffectedReader[] {
    return affectedReaders(actions, afterRemoving(index), scans).filter((reader) => reader.action > index);
}

/** The readers of one output, which stopping keeping it would leave reading nothing. */
export function readersOfOutput(
    actions: readonly WorkflowAction[],
    ordinal: number,
    name: string,
    scans: ScansParameter = SCANS_EVERYTHING
): AffectedReader[] {
    const token = outputToken(ordinal, name);
    return referencesHeld(actions, scans).filter((r) => r.ordinal === ordinal && r.token === token);
}

/** One line for a dialog: which action reads what, and which action's output that is. */
export function describeReaders(
    readers: readonly AffectedReader[],
    actions: readonly Pick<WorkflowAction, 'type'>[]
): string {
    return readers
        .map(
            (r) =>
                `action ${r.action + 1}${r.undo ? ' (undo)' : ''} reads ${r.token} ` +
                `(${actionName(r.ordinal, actions[r.ordinal]?.type)})`
        )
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
