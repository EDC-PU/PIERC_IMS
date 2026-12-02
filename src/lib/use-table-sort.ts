'use client';

import { useCallback, useMemo, useState } from 'react';

export type SortDirection = 'asc' | 'desc';

export type SortAccessors<T, K extends string> = Record<K, (row: T) => unknown>;

export interface TableSort<K extends string = string> {
  sortKey: K | null;
  sortDir: SortDirection;
  /** Cycles a column: ascending → descending → unsorted. */
  toggleSort: (key: K) => void;
}

function isEmpty(v: unknown) {
  return v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
}

function normalise(v: unknown): number | string {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return String(v);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Compares two cell values. Empty values always sort last, whatever the direction. */
export function compareValues(a: unknown, b: unknown, dir: SortDirection): number {
  const aEmpty = isEmpty(a);
  const bEmpty = isEmpty(b);
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;

  const x = normalise(a);
  const y = normalise(b);
  const result =
    typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
  return dir === 'asc' ? result : -result;
}

/**
 * Click-to-sort state for a table.
 * Pass the rows (already filtered) and one accessor per sortable column;
 * render `sorted` instead of `rows`. Unsorted keeps the original order.
 */
export function useTableSort<T, K extends string>(
  rows: T[],
  accessors: SortAccessors<T, K>,
  initial?: { key: K; dir?: SortDirection },
) {
  const [sortKey, setSortKey] = useState<K | null>(initial?.key ?? null);
  const [sortDir, setSortDir] = useState<SortDirection>(initial?.dir ?? 'asc');

  const toggleSort = useCallback(
    (key: K) => {
      if (sortKey !== key) {
        setSortKey(key);
        setSortDir('asc');
      } else if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortKey(null);
        setSortDir('asc');
      }
    },
    [sortKey, sortDir],
  );

  // Accessors are usually inline object literals, so they are read at sort
  // time rather than listed as a dependency.
  const sorted = useMemo(() => {
    if (!sortKey) return rows;
    const get = accessors[sortKey];
    if (!get) return rows;
    return rows
      .map((row, index) => ({ row, index, value: get(row) }))
      .sort((a, b) => compareValues(a.value, b.value, sortDir) || a.index - b.index)
      .map((entry) => entry.row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sortKey, sortDir]);

  const sort: TableSort<K> = { sortKey, sortDir, toggleSort };
  return { sorted, sort };
}
