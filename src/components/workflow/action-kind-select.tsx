'use client';

import type { ActionGroup } from '@/lib/workflow-action-groups';
import { OTHER_ACTION_GROUP } from '@/lib/workflow-action-groups';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * The action catalog as a picker, under the groups the API reports. With only the Other group,
 * which is all an API before groups sends, the kinds are listed flat.
 */
export function ActionKindSelect({
  groups,
  value,
  placeholder,
  label,
  className,
  onPick,
}: {
  groups: ActionGroup[];
  value: string;
  placeholder?: string;
  label: string;
  className?: string;
  onPick: (type: string) => void;
}) {
  const flat = groups.length === 1 && groups[0].name === OTHER_ACTION_GROUP;
  return (
    <Select value={value} onValueChange={onPick}>
      <SelectTrigger size="sm" className={className} aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {flat
          ? groups[0].actions.map((meta) => (
              <SelectItem key={meta.type} value={meta.type}>
                {meta.type}
              </SelectItem>
            ))
          : groups.map((group) => (
              <SelectGroup key={group.name}>
                <SelectLabel>{group.name}</SelectLabel>
                {group.actions.map((meta) => (
                  <SelectItem key={meta.type} value={meta.type}>
                    {meta.type}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
      </SelectContent>
    </Select>
  );
}
