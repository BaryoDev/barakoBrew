'use client';

import { use } from 'react';
import { PageHeader } from '@/components/patterns/page-header';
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
    const { data, isLoading } = useModules();

    if (isLoading) return <Skeleton className="h-32 w-full" />;
    const found = data?.kind === 'modules' ? data.modules.find((m) => m.name === moduleName) : undefined;
    const screen = found ? moduleScreens(found).find((s) => s.slug === decode(slug)) : undefined;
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
