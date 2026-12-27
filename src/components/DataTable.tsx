"use client";
import { ArrowDown, ArrowUp } from "lucide-react";

export type Column<R> = {
  key: string;
  label: string;
  sortKey?: string;
  align?: "left" | "right";
  render: (row: R) => React.ReactNode;
  title?: (row: R) => string | undefined;
  name?: boolean;
  hidden?: boolean;
};

type Props<R> = {
  columns: Column<R>[];
  rows: R[] | null;
  rowKey: (r: R) => string;
  sort?: { key: string; dir: "asc" | "desc" };
  onSort?: (key: string) => void;
  empty: React.ReactNode;
  error?: string | null;
  onRetry?: () => void;
  caption: string;
  /** Under 760px each row shows as a short card. */
  card?: (r: R) => React.ReactNode;
  placeholderRows?: number;
};

/** The one table used on every table screen: sticky header, sortable headers with aria-sort, 44px rows. */
export function DataTable<R>({ columns, rows, rowKey, sort, onSort, empty, error, onRetry, caption, card, placeholderRows = 8 }: Props<R>) {
  const cols = columns.filter((c) => !c.hidden);
  return (
    <>
      <div className={"twrap" + (card ? " hasCards" : "")}>
        <table className="dt">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {cols.map((c) => {
                const active = sort && c.sortKey && sort.key === c.sortKey;
                return (
                  <th key={c.key} scope="col" className={c.align === "right" ? "r" : undefined}
                    aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : c.sortKey ? "none" : undefined}>
                    {c.sortKey && onSort ? (
                      <button onClick={() => onSort(c.sortKey!)}>
                        {c.label}
                        {active && (sort!.dir === "asc" ? <ArrowUp className="ico" style={{ width: 13, height: 13 }} aria-hidden /> : <ArrowDown className="ico" style={{ width: 13, height: 13 }} aria-hidden />)}
                      </button>
                    ) : c.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows === null && !error && Array.from({ length: placeholderRows }, (_, i) => (
              <tr key={i} aria-hidden>{cols.map((c, j) => <td key={c.key}><span className="ph" style={{ width: j === 0 ? 110 : 60 + ((i + j) % 3) * 20 }} /></td>)}</tr>
            ))}
            {error && <tr><td colSpan={cols.length} style={{ height: 64 }}><span className="late">{error}</span> {onRetry && <button className="btn ml-2" onClick={onRetry}>Try again</button>}</td></tr>}
            {rows && rows.length === 0 && !error && <tr><td colSpan={cols.length} style={{ height: 64 }}>{empty}</td></tr>}
            {rows?.map((r) => (
              <tr key={rowKey(r)}>
                {cols.map((c) => (
                  <td key={c.key} className={(c.align === "right" ? "r " : "") + (c.name ? "name" : "")} title={c.title?.(r)}>{c.render(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {card && (
        <div className="cards">
          {rows === null && !error && <p className="p-4 soft">Loading</p>}
          {error && <p className="p-4 late">{error}</p>}
          {rows && rows.length === 0 && !error && <div className="p-4">{empty}</div>}
          {rows?.map((r) => <div key={rowKey(r)}>{card(r)}</div>)}
        </div>
      )}
    </>
  );
}
