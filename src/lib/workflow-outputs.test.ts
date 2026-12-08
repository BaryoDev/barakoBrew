import { describe, it, expect } from 'vitest';
import type { WorkflowAction, WorkflowActionMetadata } from '@/types/workflow';
import {
    affectedReaders,
    captureProblem,
    describeReaders,
    insertToken,
    offeredOutputs,
    outputToken,
    readersAfterRemoving,
    readersOfOutput,
    readsOutputs,
    referencesIn,
    withOutputFields,
    type ScansParameter,
} from './workflow-outputs';

const NAME_MESSAGE = 'An output name is letters, digits and underscores, at most 64 characters';

describe('captureProblem', () => {
    it('accepts letters, digits and underscores, in any case', () => {
        expect(captureProblem('total', [])).toBeNull();
        expect(captureProblem('Order_9', [])).toBeNull();
        expect(captureProblem('9', [])).toBeNull();
        expect(captureProblem('_', [])).toBeNull();
    });

    it('refuses anything else, with the words the API uses', () => {
        for (const name of ['', 'a-b', 'a b', 'a.b', ' a', 'a ', 'né', 'a\n', '{{x}}']) {
            expect(captureProblem(name, []), JSON.stringify(name)).toBe(NAME_MESSAGE);
        }
    });

    it('accepts 64 characters and refuses 65', () => {
        expect(captureProblem('a'.repeat(64), [])).toBeNull();
        expect(captureProblem('a'.repeat(65), [])).toBe(NAME_MESSAGE);
    });

    it('refuses a repeat, and reads case as the API does, so Total is not total', () => {
        expect(captureProblem('total', ['total'])).toBe("'total' is listed twice");
        expect(captureProblem('Total', ['total'])).toBeNull();
    });

    it('accepts the twentieth name and refuses the twenty-first', () => {
        const nineteen = Array.from({ length: 19 }, (_, i) => `n${i}`);
        const twenty = [...nineteen, 'n19'];
        expect(captureProblem('n19', nineteen)).toBeNull();
        expect(captureProblem('n20', twenty)).toBe('An action keeps at most 20 outputs');
    });

    it('says a bad name before a full list, as the API lists them', () => {
        const twenty = Array.from({ length: 20 }, (_, i) => `n${i}`);
        expect(captureProblem('bad name', twenty)).toBe(NAME_MESSAGE);
    });
});

function chain(...captures: (string[] | undefined)[]): WorkflowAction[] {
    return captures.map((capture) => ({ type: 'Webhook', parameters: {}, capture }));
}

describe('offeredOutputs', () => {
    const three = chain(['reference', 'total'], ['paid'], undefined);

    it('offers nothing to the first action', () => {
        expect(offeredOutputs(three, 0)).toEqual([]);
    });

    it('offers an action the names of the ones before it, counted from zero', () => {
        expect(offeredOutputs(three, 1).map((o) => o.token)).toEqual([
            '{{actions.0.reference}}',
            '{{actions.0.total}}',
        ]);
        expect(offeredOutputs(three, 2).map((o) => o.token)).toEqual([
            '{{actions.0.reference}}',
            '{{actions.0.total}}',
            '{{actions.1.paid}}',
        ]);
    });

    it('does not offer a name from the action itself or from one after it', () => {
        expect(offeredOutputs(three, 1).map((o) => o.ordinal)).not.toContain(1);
        expect(offeredOutputs(three, 1).map((o) => o.ordinal)).not.toContain(2);
    });

    it('says which action each name is from, as the heading says it', () => {
        const actions = [{ type: 'PostInvoice', capture: ['invoiceId'] }, { type: 'Notify' }];
        expect(offeredOutputs(actions, 1).map((o) => o.label)).toEqual([
            'Action 1, PostInvoice: {{actions.0.invoiceId}}',
        ]);
    });

    it('lets an undo read the action it undoes as well as the ones before', () => {
        expect(offeredOutputs(three, 1, true).map((o) => o.token)).toEqual([
            '{{actions.0.reference}}',
            '{{actions.0.total}}',
            '{{actions.1.paid}}',
        ]);
        expect(offeredOutputs(three, 0, true).map((o) => o.token)).toEqual([
            '{{actions.0.reference}}',
            '{{actions.0.total}}',
        ]);
    });
});

describe('insertToken', () => {
    it('puts the token at the caret', () => {
        expect(insertToken('Hello !', '{{a}}', 6, 6)).toEqual({ value: 'Hello {{a}}!', caret: 11 });
    });

    it('replaces the selected text', () => {
        expect(insertToken('Hello world', '{{a}}', 6, 11)).toEqual({ value: 'Hello {{a}}', caret: 11 });
        expect(insertToken('Hello world', '{{a}}', 11, 6)).toEqual({ value: 'Hello {{a}}', caret: 11 });
    });

    it('goes on the end when the input gives no caret', () => {
        expect(insertToken('Hello ', '{{a}}', null, null)).toEqual({ value: 'Hello {{a}}', caret: 11 });
    });
});

describe('referencesIn', () => {
    it('reads the references the API reads, and not other placeholders', () => {
        expect(referencesIn('A {{actions.0.total}} B {{ actions.12.ref_2 }} {{data.Name}} {{actions.0.bad-name}}')).toEqual([
            { ordinal: 0, name: 'total' },
            { ordinal: 12, name: 'ref_2' },
        ]);
        expect(outputToken(3, 'x')).toBe('{{actions.3.x}}');
    });
});

describe('readsOutputs', () => {
    it('leaves out the parameters the API resolves itself', () => {
        expect(readsOutputs('Conditional', 'Condition')).toBe(false);
        expect(readsOutputs('Conditional', 'ThenActions')).toBe(false);
        expect(readsOutputs('Publish', 'Payload')).toBe(false);
        expect(readsOutputs('Email', 'Template')).toBe(false);
        expect(readsOutputs('Email', 'Body')).toBe(true);
        expect(readsOutputs('Email', 'Attachments')).toBe(true);
        expect(readsOutputs('Webhook', 'Url')).toBe(true);
    });

    it('leaves out a Query slug when the API does not say which parameters it resolves', () => {
        expect(readsOutputs('Query', 'Query')).toBe(false);
        expect(readsOutputs('Query', 'Query', {})).toBe(false);
    });

    it('leaves out what the catalog lists, without regard to case, for any kind', () => {
        const meta = { selfResolvedParameters: ['Query', 'RawBody'] };
        expect(readsOutputs('Lookup', 'rawbody', meta)).toBe(false);
        expect(readsOutputs('Lookup', 'RAWBODY', meta)).toBe(false);
        expect(readsOutputs('Query', 'Query', meta)).toBe(false);
        expect(readsOutputs('Lookup', 'Subject', meta)).toBe(true);
    });

    it('reads a parameter the catalog does not list, and still leaves out a built-in one', () => {
        expect(readsOutputs('Lookup', 'RawBody', { selfResolvedParameters: [] })).toBe(true);
        expect(readsOutputs('Conditional', 'Condition', { selfResolvedParameters: [] })).toBe(false);
    });
});

describe('what removing an action leaves wrong', () => {
    function reading(...texts: string[]): WorkflowAction[] {
        return texts.map((text) => ({ type: 'Webhook', parameters: { Url: text } }));
    }

    it('names a later action that reads the removed one', () => {
        const readers = readersAfterRemoving(reading('', '{{actions.0.total}}', ''), 0);
        expect(readers).toEqual([{ action: 1, undo: false, ordinal: 0, token: '{{actions.0.total}}' }]);
    });

    it('names a later action that reads one after the removed one, which then has another number', () => {
        const readers = readersAfterRemoving(reading('', '', '{{actions.1.total}}'), 0);
        expect(readers).toEqual([{ action: 2, undo: false, ordinal: 1, token: '{{actions.1.total}}' }]);
    });

    it('does not name a reader of an action before the removed one', () => {
        expect(readersAfterRemoving(reading('', '{{actions.0.total}}', ''), 2)).toEqual([]);
    });

    it('does not name an earlier action that reads ahead, which the API already warns about', () => {
        expect(readersAfterRemoving(reading('{{actions.1.total}}', ''), 1)).toEqual([]);
    });

    it('does not name a reader that is itself removed', () => {
        expect(readersAfterRemoving(reading('', '{{actions.0.total}}'), 1)).toEqual([]);
    });

    it('reads the undo of a later action too', () => {
        const actions: WorkflowAction[] = [
            { type: 'Webhook', parameters: {} },
            { type: 'Webhook', parameters: {}, compensate: { type: 'Void', parameters: { Id: '{{actions.0.ref}}' } } },
        ];
        const readers = readersAfterRemoving(actions, 0);
        expect(readers).toEqual([{ action: 1, undo: true, ordinal: 0, token: '{{actions.0.ref}}' }]);
        expect(describeReaders(readers, actions)).toBe('action 2 (undo) reads {{actions.0.ref}} (Action 1, Webhook)');
    });

    it('serves a move as it serves a removal', () => {
        // Action 0 and 1 swap. Action 2 reads 1, which is now at position 0, so the text is wrong.
        const swap = (position: number) => (position === 0 ? 1 : position === 1 ? 0 : position);
        const readers = affectedReaders(reading('', '', '{{actions.1.total}}'), swap);
        expect(readers).toEqual([{ action: 2, undo: false, ordinal: 1, token: '{{actions.1.total}}' }]);
        // Action 3 reads action 2, which does not move.
        expect(affectedReaders(reading('', '', '', '{{actions.2.total}}'), swap)).toEqual([]);
    });
});

describe('which parameters are read for readers', () => {
    const scans = (type: string, parameter: string) => readsOutputs(type, parameter);

    it('does not count a parameter the API sends as written', () => {
        const actions: WorkflowAction[] = [
            { type: 'Webhook', parameters: {} },
            { type: 'Conditional', parameters: { Condition: '{{actions.0.total}} > 3' } },
        ];
        expect(readersAfterRemoving(actions, 0)).toHaveLength(1);
        expect(readersAfterRemoving(actions, 0, scans)).toEqual([]);
    });

    it('does not count a parameter the catalog says the action resolves itself', () => {
        const actions: WorkflowAction[] = [
            { type: 'Webhook', parameters: {} },
            { type: 'Lookup', parameters: { Raw: '{{actions.0.total}}' } },
        ];
        const listed: ScansParameter = (type, parameter) =>
            readsOutputs(type, parameter, { selfResolvedParameters: ['Raw'] });
        expect(readersAfterRemoving(actions, 0, listed)).toEqual([]);
    });

    it('still counts an email attachment, which reads outputs itself', () => {
        const actions: WorkflowAction[] = [
            { type: 'Webhook', parameters: {} },
            { type: 'Email', parameters: { Attachments: '{{actions.0.file}}' } },
        ];
        expect(readersAfterRemoving(actions, 0, scans)).toEqual([
            { action: 1, undo: false, ordinal: 0, token: '{{actions.0.file}}' },
        ]);
    });

    it('does not count a parameter the page does not send', () => {
        const actions: WorkflowAction[] = [
            { type: 'Webhook', parameters: {} },
            { type: 'Email', parameters: { Subject: '{{actions.0.total}}', To: 'a@example.com' } },
        ];
        const hidden: ScansParameter = (_type, parameter) => parameter !== 'Subject';
        expect(readersAfterRemoving(actions, 0, hidden)).toEqual([]);
    });
});

describe('readersOfOutput', () => {
    const actions: WorkflowAction[] = [
        { type: 'Webhook', parameters: {}, compensate: { type: 'Void', parameters: { Id: '{{actions.0.ref}}' } } },
        { type: 'Webhook', parameters: { Url: 'a {{actions.0.ref}} b {{actions.0.other}}' } },
    ];

    it('names the actions and undos that read that name of that action, and no other', () => {
        expect(readersOfOutput(actions, 0, 'ref')).toEqual([
            { action: 0, undo: true, ordinal: 0, token: '{{actions.0.ref}}' },
            { action: 1, undo: false, ordinal: 0, token: '{{actions.0.ref}}' },
        ]);
        expect(readersOfOutput(actions, 0, 'unread')).toEqual([]);
        expect(readersOfOutput(actions, 1, 'ref')).toEqual([]);
    });
});

describe('withOutputFields', () => {
    const webhook: WorkflowActionMetadata = {
        type: 'Webhook',
        description: '',
        requiredParameters: ['Url'],
        exampleConfiguration: '{}',
    };
    const base: WorkflowAction = { type: 'Webhook', parameters: { Url: 'https://a.example' } };

    it('sends neither field to an API before the contract that carries them', () => {
        const action: WorkflowAction = {
            ...base,
            capture: ['total'],
            compensate: { type: 'Webhook', parameters: { Url: 'https://undo.example' } },
        };
        const sent = withOutputFields(action, webhook, false);
        expect(sent).toEqual(base);
        expect('capture' in sent).toBe(false);
        expect('compensate' in sent).toBe(false);
    });

    it('leaves an action with neither field exactly as it was', () => {
        const sent = withOutputFields(base, undefined, true);
        expect(sent).toEqual(base);
        expect(Object.keys(sent)).toEqual(['type', 'parameters']);
    });

    it('leaves out an emptied capture list and sends a filled one', () => {
        expect('capture' in withOutputFields({ ...base, capture: [] }, undefined, true)).toBe(false);
        expect(withOutputFields({ ...base, capture: ['total'] }, undefined, true).capture).toEqual(['total']);
    });

    it('sends a removed undo as null', () => {
        const sent = withOutputFields({ ...base, compensate: null }, undefined, true);
        expect(sent.compensate).toBeNull();
        expect('compensate' in sent).toBe(true);
    });

    it('does not send a stored secret that was left blank, and never sends secretSet', () => {
        const sent = withOutputFields(
            {
                ...base,
                compensate: {
                    type: 'Webhook',
                    parameters: { Url: 'https://undo.example', Secret: '' },
                    secretSet: true,
                },
            },
            webhook,
            true
        );
        expect(sent.compensate).toEqual({ type: 'Webhook', parameters: { Url: 'https://undo.example' } });
        expect(sent.compensate).not.toHaveProperty('secretSet');
    });

    it('sends a secret that was typed, and keeps a blank required parameter', () => {
        const typed = withOutputFields(
            { ...base, compensate: { type: 'Webhook', parameters: { Url: '', Secret: 'new-one' } } },
            webhook,
            true
        );
        expect(typed.compensate?.parameters).toEqual({ Url: '', Secret: 'new-one' });
    });
});
