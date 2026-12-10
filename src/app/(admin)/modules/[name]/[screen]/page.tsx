'use client';

import { use } from 'react';
import { useSetCrumbTitle } from '@/components/crumb-title';
import { PageHeader } from '@/components/patterns/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ScreenView } from '@/components/modules/screens/screen-view';
import { useModules } from '@/hooks/use-modules';
import { moduleDisplayName } from '@/lib/module-catalog';
import { moduleScreens } from '@/lib/module-screens';

function decode(part: string): string {
    try {
        return decodeURIComponent(part);
    } catch {
        return part;
    }
}

export default function ModuleScreenPage({ params }: { params: Promise<{ name: string; screen: string }> }) {
    const { name, screen: slug } = use(params);
    const moduleName = decode(name);
    const { data, isLoading, isError, refetch } = useModules();
    const found = data?.kind === 'modules' ? data.modules.find((m) => m.name === moduleName) : undefined;
    const screen = found ? moduleScreens(found).find((s) => s.slug === decode(slug)) : undefined;
    useSetCrumbTitle(screen?.title);

    if (isLoading) return <Skeleton className="h-32 w-full" />;
    if (isError) {
        return (
            <div className="space-y-3">
                <p className="text-muted-foreground text-sm">Could not load the module list. Try again.</p>
                <Button type="button" variant="outline" onClick={() => void refetch()}>
                    Try again
                </Button>
            </div>
        );
    }
    if (data?.kind === 'unreadable') {
        return <p className="text-muted-foreground text-sm">You cannot see the module list, so this screen cannot be drawn.</p>;
    }
    if (!found || !screen) {
        return <p className="text-muted-foreground text-sm">This screen is not on this deployment.</p>;
    }
    return (
        <>
            <PageHeader title={screen.title} description={moduleDisplayName(found)} />
            <ScreenView module={found} screen={screen} />
        </>
    );
}
