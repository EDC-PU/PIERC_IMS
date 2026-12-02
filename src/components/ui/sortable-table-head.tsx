'use client';

import * as React from 'react';
import { ArrowUpDown, ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TableHead } from '@/components/ui/table';
import type { TableSort } from '@/lib/use-table-sort';

interface SortableTableHeadProps<K extends string> extends React.ComponentProps<'th'> {
  sort: TableSort<K>;
  column: K;
  /** Render a plain <th> instead of the styled TableHead (for raw <table> markup). */
  plain?: boolean;
}

/**
 * Table header cell that sorts its column when clicked.
 * Keeps the className you'd give a normal TableHead; right-aligned
 * headers (`text-right`) put the arrow on the left of the label.
 */
export function SortableTableHead<K extends string>({
  sort,
  column,
  plain,
  className,
  children,
  ...props
}: SortableTableHeadProps<K>) {
  const active = sort.sortKey === column;
  const alignRight = /\btext-right\b/.test(className ?? '');
  const Icon = !active ? ArrowUpDown : sort.sortDir === 'asc' ? ChevronUp : ChevronDown;
  const ariaSort = active ? (sort.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';

  const content = (
    <button
      type="button"
      onClick={() => sort.toggleSort(column)}
      className={cn(
        'group/sort inline-flex items-center gap-1.5 select-none rounded-sm cursor-pointer',
        'hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
        alignRight && 'flex-row-reverse',
        active && 'text-slate-900',
      )}
      style={{ font: 'inherit', letterSpacing: 'inherit', textTransform: 'inherit' }}
      title={`Sort by ${typeof children === 'string' ? children : 'this column'}`}
    >
      <span>{children}</span>
      <Icon
        aria-hidden
        className={cn(
          'h-3.5 w-3.5 shrink-0 transition-opacity',
          active ? 'opacity-100 text-primary' : 'opacity-40 group-hover/sort:opacity-80',
        )}
      />
    </button>
  );

  if (plain) {
    return (
      <th aria-sort={ariaSort} className={className} {...props}>
        {content}
      </th>
    );
  }
  return (
    <TableHead aria-sort={ariaSort} className={className} {...props}>
      {content}
    </TableHead>
  );
}
