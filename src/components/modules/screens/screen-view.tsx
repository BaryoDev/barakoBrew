'use client';

import { isDrawable, type ModuleScreen } from '@/lib/module-screens';
import type { ModuleSummary } from '@/types/modules';
import { DetailScreen } from './detail-screen';
import { FormScreen } from './form-screen';
import { ListScreen } from './list-screen';

/** One module screen, drawn by its kind. A screen this console cannot draw says so. */
export function ScreenView({ module, screen }: { module: ModuleSummary; screen: ModuleScreen }) {
    if (!isDrawable(screen)) {
        return (
            <p className="text-muted-foreground text-sm">
                This console cannot draw a screen backed by a content type yet.
            </p>
        );
    }
    switch (screen.kind) {
        case 'list':
            return <ListScreen module={module} screen={screen} />;
        case 'form':
            return <FormScreen module={module} screen={screen} />;
        case 'detail':
            return <DetailScreen module={module} screen={screen} />;
    }
}
