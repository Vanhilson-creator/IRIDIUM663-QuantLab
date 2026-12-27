import { downloadTextFile } from '../../core/reportExporter';

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = typeof val === 'number' ? (Number.isFinite(val) ? String(val) : '') : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function rowsToCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headLine, ...bodyLines].join('\n');
}

export function exportCsv(filename: string, headers: string[], rows: Array<Array<unknown>>): void {
  downloadTextFile(filename, rowsToCsv(headers, rows), 'text/csv');
}
