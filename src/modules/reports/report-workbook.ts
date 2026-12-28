import writeExcelFile, {
  type CellObject,
  type Row,
} from 'write-excel-file/node';
import type { ReportRow } from './report-center.repository.js';
import type { ColumnKind, ReportColumn } from './report-tables.js';

export interface WorkbookSheet {
  title: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Rows of the report. Larger than `rows` when the file was cut short. */
  count: number;
  totals: ReportRow;
}

export type SummaryLine = [
  label: string,
  value: string | number | { day: string } | { at: Date } | { money: number },
];

const FORMATS: Record<ColumnKind, string | undefined> = {
  text: undefined,
  number: '#,##0',
  money: '#,##0.00',
  percent: '0.0%',
  date: 'dd mmm yyyy',
  datetime: 'dd mmm yyyy hh:mm',
};
const WIDTHS: Record<ColumnKind, number> = {
  text: 14,
  number: 10,
  money: 14,
  percent: 10,
  date: 13,
  datetime: 18,
};
/** Excel cuts a cell off here and then calls the file damaged. */
const CELL_LENGTH = 32_000;
const ADDIS_AHEAD = 3 * 3_600_000;
const HEAD = {
  fontWeight: 'bold',
  backgroundColor: '#0F4FA8',
  color: '#FFFFFF',
  height: 24,
  alignVertical: 'center',
} as const;
const STRONG = {
  fontWeight: 'bold',
  topBorderStyle: 'thin',
  topBorderColor: '#0F4FA8',
} as const;

/** Excel has no time zones, so a moment is written as the clock in Addis Ababa. */
const addisClock = (at: Date) => new Date(at.getTime() + ADDIS_AHEAD);

/** Real numbers and dates, so Excel can sort, filter and add them up. */
function cell(value: ReportRow[string] | undefined, kind: ColumnKind) {
  if (value === null || value === undefined || value === '') return null;
  const format = FORMATS[kind];
  switch (kind) {
    case 'text':
      return { value: String(value).slice(0, CELL_LENGTH), type: String };
    case 'date':
      return { value: new Date(`${value}T00:00:00Z`), type: Date, format };
    case 'datetime':
      return { value: addisClock(new Date(value)), type: Date, format };
    case 'percent':
      return { value: Number(value) / 100, type: Number, format };
    default:
      return { value: Number(value), type: Number, format };
  }
}

function sheet({ title, columns, rows, totals }: WorkbookSheet) {
  const right = (column: ReportColumn) =>
    ['number', 'money', 'percent'].includes(column.kind);
  const data: Row[] = [
    columns.map((column) => ({
      ...HEAD,
      value: column.label,
      align: right(column) ? 'right' : 'left',
    })),
    ...rows.map((row) =>
      columns.map((column) => cell(row[column.key], column.kind)),
    ),
  ];
  if (rows.length > 1 && columns.some((column) => column.total)) {
    data.push(
      columns.map((column, index) => ({
        ...(column.total
          ? cell(totals[column.key], column.kind)
          : { value: index === 0 ? 'Total' : undefined, type: String }),
        ...STRONG,
      })) as CellObject[],
    );
  }
  return {
    sheet: title,
    data,
    columns: columns.map((column) => {
      const longest = Math.max(
        column.label.length + 4,
        ...(column.kind === 'text'
          ? rows
              .slice(0, 500)
              .map((row) => String(row[column.key] ?? '').length)
          : [0]),
      );
      return { width: Math.min(Math.max(longest, WIDTHS[column.kind]), 48) };
    }),
    orientation: 'landscape' as const,
    stickyRowsCount: 1,
    stickyColumnsCount: 1,
    // The total stays outside, or a filter would hide or move it.
    ...(rows.length > 0
      ? {
          autoFilter: {
            from: { row: 1, column: 1 },
            to: { row: rows.length + 1, column: columns.length },
          },
        }
      : {}),
  };
}

function summaryCell(value: SummaryLine[1]) {
  if (typeof value === 'string') return { value, type: String };
  if (typeof value === 'number') return cell(value, 'number');
  if ('money' in value) return cell(value.money, 'money');
  if ('day' in value) return cell(value.day, 'date');
  return cell(value.at.toISOString(), 'datetime');
}

/** A first sheet with the filters and key figures, then one sheet per report. */
export function reportWorkbook(
  summary: SummaryLine[],
  sheets: WorkbookSheet[],
): Promise<Buffer> {
  const cut = sheets.filter((item) => item.count > item.rows.length);
  const lines: SummaryLine[] = [
    ...summary,
    ...cut.map((item): SummaryLine => [
      item.title,
      `First ${item.rows.length} of ${item.count} rows`,
    ]),
  ];
  return writeExcelFile(
    [
      {
        sheet: 'Summary',
        data: [
          [
            { ...HEAD, value: 'Gibe report' },
            { ...HEAD, value: '' },
          ],
          ...lines.map(([label, value]) => {
            const written = summaryCell(value);
            return [
              { value: label, type: String, fontWeight: 'bold' as const },
              written ? { ...written, align: 'left' as const } : null,
            ];
          }),
        ],
        columns: [{ width: 28 }, { width: 40 }],
      },
      ...sheets.map(sheet),
    ],
    { fontFamily: 'Calibri', fontSize: 11 },
  ).toBuffer();
}
