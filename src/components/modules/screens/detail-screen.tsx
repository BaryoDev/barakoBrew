'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/patterns/confirm-dialog';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiErrorMessage, isForbidden } from '@/lib/api';
import { resolvePath, type ModuleScreen, type ScreenAction } from '@/lib/module-screens';
import { cn } from '@/lib/utils';
import type { ModuleSummary } from '@/types/modules';
import {
    callAction,
    displayValue,
    isBool,
    isMono,
    isNumber,
    readRecord,
    useRefreshScreens,
    useScreenData,
    type Row,
} from './screen-data';

/** A detail screen: one record from the route, each field as a label and its value. */
export function DetailScreen({ module, screen }: { module: ModuleSummary; screen: ModuleScreen }) {
    const query = useScreenData(module.name, screen);
    const refresh = useRefreshScreens(module.name);
    const [confirming, setConfirming] = useState<ScreenAction | null>(null);
    const record = query.isSuccess ? readRecord(query.data) : null;

    async function run(action: ScreenAction, row: Row) {
        try {
            await callAction(module, action, row);
            toast.success(`${action.label} done`);
            await refresh();
        } catch (error) {
            toast.error(apiErrorMessage(error, `${action.label} failed`));
        }
    }

    if (query.isLoading) return <Skeleton className="h-32 w-full" />;
    if (query.isError) {
        return (
            <p className="text-muted-foreground text-sm">
                {isForbidden(query.error)
                    ? 'You do not have permission to view this module. Ask an admin for access.'
                    : 'Could not load this screen.'}
            </p>
        );
    }
    if (!record) return <p className="text-muted-foreground text-sm">The API sent nothing this console can show here.</p>;

    const actions = screen.actions.filter((a) => resolvePath(a.path, record, module.consoleRoutePrefix) !== null);

    return (
        <Card className="max-w-2xl" data-testid="module-detail">
            <CardContent className="space-y-5">
                <dl className="grid gap-3">
                    {screen.fields.map((f) => (
                        <div key={f.name} className="grid gap-0.5">
                            <dt className="text-muted-foreground text-xs font-bold">{f.label}</dt>
                            <dd className={cn('text-sm break-words', (isMono(f) || isNumber(f)) && 'font-mono tabular-nums')}>
                                {isBool(f) ? (
                                    <StatusBadge tone={record[f.name] === true ? 'success' : 'muted'}>
                                        {displayValue(f, record[f.name])}
                                    </StatusBadge>
                                ) : (
                                    displayValue(f, record[f.name])
                                )}
                            </dd>
                        </div>
                    ))}
                </dl>
                {actions.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {actions.map((a) => (
                            <Button
                                key={a.name}
                                type="button"
                                variant="outline"
                                className={cn(a.method === 'DELETE' && 'text-destructive')}
                                onClick={() => (a.method === 'DELETE' ? setConfirming(a) : void run(a, record))}
                            >
                                {a.label}
                            </Button>
                        ))}
                    </div>
                )}
                <ConfirmDialog
                    open={confirming !== null}
                    onOpenChange={(open) => !open && setConfirming(null)}
                    title={confirming ? `${confirming.label}?` : ''}
                    description={confirming ? `This sends DELETE ${resolvePath(confirming.path, record, module.consoleRoutePrefix) ?? confirming.path}. It cannot be undone.` : ''}
                    confirmLabel={confirming?.label ?? 'Confirm'}
                    destructive
                    onConfirm={() => confirming && void run(confirming, record)}
                />
            </CardContent>
        </Card>
    );
}
