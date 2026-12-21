/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection)
 * before quoting CSV cells.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function toCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const headLine = headers.map((h) => sanitizeCsvCell(h)).join(',');
  const bodyLines = rows.map((row) => headers.map((h) => sanitizeCsvCell(row[h])).join(','));
  return [headLine, ...bodyLines].join('\n');
}
