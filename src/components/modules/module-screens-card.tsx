'use client';

import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { drawableScreens, screenHref } from '@/lib/module-screens';
import type { ModuleSummary } from '@/types/modules';

/** Links to the screens the module declares for this caller. Nothing at all when it declares none. */
export function ModuleScreensCard({ module }: { module: ModuleSummary }) {
    const screens = drawableScreens(module);
    if (screens.length === 0) return null;
    return (
        <Card data-testid="module-screens">
            <CardHeader>
                <CardTitle className="text-sm font-medium">Screens</CardTitle>
            </CardHeader>
            <CardContent>
                <ul className="space-y-1">
                    {screens.map((s) => (
                        <li key={s.slug}>
                            <Link
                                href={screenHref(module.name, s.slug)}
                                className="text-accent-foreground flex min-h-11 items-center text-sm font-medium hover:underline"
                            >
                                {s.title}
                            </Link>
                        </li>
                    ))}
                </ul>
            </CardContent>
        </Card>
    );
}
