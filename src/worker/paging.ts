/** Lists shown newest first, one page at a time. The cursor marks the last row of a page. */
export const PAGE = 100;

/** The place in the list to continue from: the exact time (to the microsecond) and the id of a row. */
export type Cursor = { at: string; id: string };

const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)~([a-zA-Z0-9_-]{1,128})$/;

/** No cursor: from the newest row. null: the cursor is not one of ours. */
export function readCursor(raw: string | undefined): Cursor | null {
  if (!raw) return { at: 'infinity', id: '' };
  const m = CURSOR.exec(raw);
  return m && !Number.isNaN(Date.parse(m[1])) ? { at: m[1], id: m[2] } : null;
}

/** Splits PAGE + 1 rows into the page and the cursor of the next one (null on the last page). Rows carry `cursor_at`. */
export function splitPage<T extends Record<string, unknown>>(rows: T[]): { page: T[]; last: Cursor | null; next: string | null } {
  const page = rows.slice(0, PAGE);
  const end = page.at(-1);
  if (rows.length <= PAGE || !end) return { page, last: null, next: null };
  const last = { at: String(end.cursor_at), id: String(end.id) };
  return { page, last, next: `${last.at}~${last.id}` };
}
