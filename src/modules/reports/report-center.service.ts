import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import {
  REPORT_NAMES,
  type ReportExportQuery,
  type ReportFilters,
  type ReportName,
  type ReportTableQuery,
} from './dto/report.query.js';
import {
  ReportCenterRepository,
  type OverviewFigures,
} from './report-center.repository.js';
import { narrowsProducts } from './report-scope.js';
import {
  REPORT_TABLES,
  type ReportContext,
  type ReportDefinition,
} from './report-tables.js';
import {
  buckets,
  reportWindow,
  shiftDay,
  type ReportWindow,
} from './report-window.js';
import { reportWorkbook, type SummaryLine } from './report-workbook.js';

const PAGE_SIZE = 25;
/** More than any page needs, and still a file that opens quickly. */
const EXPORT_ROWS = 50_000;

type Permissions = ReadonlySet<string>;
type TableChoice = Pick<ReportTableQuery, 'q' | 'show' | 'sort' | 'dir'>;

/** Every report, narrowed by the same filters, on the page and in Excel. */
@Injectable()
export class ReportCenterService {
  constructor(private readonly data: ReportCenterRepository) {}

  async options(permissions: Permissions) {
    return {
      ...(await this.data.options()),
      reports: allowed(permissions),
    };
  }

  async overview(filters: ReportFilters, permissions: Permissions) {
    const window = await this.window(filters);
    const top = (name: ReportName, limit: number, choice?: TableChoice) =>
      this.read(name, filters, window, permissions, limit, 0, choice);
    const [
      figures,
      profit,
      series,
      outcomes,
      refunded,
      testOrders,
      product,
      best,
      idle,
      categories,
      brands,
      payments,
      zones,
    ] = await Promise.all([
      this.data.figures(window, filters),
      this.data.profit(window, filters),
      this.data.series(window, filters),
      this.data.outcomes(window, filters),
      this.data.refunded(window, filters),
      this.data.testOrders(window, filters),
      filters.product ? this.data.product(window, filters.product) : null,
      top('products', 6, { show: 'sold' }),
      top('products', 6, { show: 'unsold', sort: 'idleDays', dir: 'desc' }),
      top('categories', 100),
      top('brands', 100),
      top('payments', 100),
      top('zones', 100),
    ]);
    const now = figures.find((row) => row.current);
    const before = figures.find((row) => !row.current);
    const profitNow = profit.find((row) => row.current);
    const profitBefore = profit.find((row) => !row.current);
    const metrics = (row: OverviewFigures | undefined) => {
      const sales = Number(row?.sales ?? 0);
      return {
        sales,
        orders: row?.orders ?? 0,
        units: row?.units ?? 0,
        average: row?.paidOrders ? sales / row.paidOrders : 0,
        buyers: row?.buyers ?? 0,
      };
    };

    return {
      period: {
        from: window.from,
        to: window.to,
        previousFrom: window.comparable
          ? shiftDay(window.from, -window.days)
          : null,
        previousTo: window.comparable
          ? shiftDay(window.to, -window.days)
          : null,
        unit: window.unit,
      },
      /** `products` counts only the lines of the chosen products. */
      basis: narrowsProducts(filters) ? 'products' : 'orders',
      product,
      current: {
        ...metrics(now),
        paidOrders: now?.paidOrders ?? 0,
        returningBuyers: now?.returningBuyers ?? 0,
        profit: Number(profitNow?.profit ?? 0),
        discounts: Number(now?.discounts ?? 0),
        delivery: Number(now?.delivery ?? 0),
        refunded: Number(refunded.current),
      },
      previous: window.comparable
        ? {
            ...metrics(before),
            paidOrders: before?.paidOrders ?? 0,
            returningBuyers: before?.returningBuyers ?? 0,
            profit: Number(profitBefore?.profit ?? 0),
            discounts: Number(before?.discounts ?? 0),
            delivery: Number(before?.delivery ?? 0),
            refunded: Number(refunded.previous),
          }
        : null,
      uncostedUnits: profitNow?.uncostedUnits ?? 0,
      testOrders,
      series: buckets(window).map((at) => ({
        at,
        previousAt: shiftDay(at, -window.days),
        current: metrics(
          series.find((row) => row.current && row.bucket === at),
        ),
        previous: metrics(
          series.find((row) => !row.current && row.bucket === at),
        ),
      })),
      outcomes,
      best: best.rows,
      idle: idle.rows,
      unsoldProducts: idle.count,
      categories: categories.rows,
      brands: brands.rows,
      payments: payments.rows,
      zones: zones.rows,
    };
  }

  async table(
    name: ReportName,
    query: ReportTableQuery,
    permissions: Permissions,
  ) {
    const definition = REPORT_TABLES[name];
    if (definition.permission && !permissions.has(definition.permission)) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You do not have permission to see this report.',
      );
    }
    const window = await this.window(query);
    const result = await this.read(
      name,
      query,
      window,
      permissions,
      PAGE_SIZE,
      (query.page - 1) * PAGE_SIZE,
      query,
    );
    const { sort, dir } = sorting(definition, query);
    return {
      report: name,
      period: { from: window.from, to: window.to },
      columns: definition.columns.filter((column) => !column.exportOnly),
      sort,
      dir,
      page: query.page,
      pageSize: PAGE_SIZE,
      total: result.count,
      totals: result.totals,
      rows: result.rows,
    };
  }

  /** The same rows as the page, without its page limit, as an Excel file. */
  async export(
    query: ReportExportQuery,
    staff: StaffPrincipal,
    ip: string | null,
  ) {
    const { report, q, show, sort, dir, ...filters } = query;
    if (report !== 'all' && !allowed(staff.permissions).includes(report)) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'You do not have permission to export this report.',
      );
    }
    const window = await this.window(filters);
    const names = report === 'all' ? allowed(staff.permissions) : [report];
    const sheets = [];
    // One after another: an export must not take every database connection.
    for (const name of names) {
      const { rows, count, totals } = await this.read(
        name,
        filters,
        window,
        staff.permissions,
        EXPORT_ROWS,
        0,
        // A search or a sort belongs to the report on the page.
        report === 'all' ? undefined : { q, show, sort, dir },
      );
      const { title, columns } = REPORT_TABLES[name];
      sheets.push({ title, columns, rows, count, totals });
    }
    const summary = await this.summary(filters, window, staff);
    if (report !== 'all') {
      if (q) summary.push(['Search', q]);
      if (show !== 'all') {
        summary.push(['Products', show === 'sold' ? 'Sold' : 'Not sold']);
      }
    }
    const file = await reportWorkbook(summary, sheets);
    await this.data.logExport(
      staff.staffId,
      report,
      { ...filters, ...(q ? { q } : {}) },
      ip,
    );
    return {
      file,
      name: `gibe-${report === 'all' ? 'reports' : report}-${window.from}-to-${window.to}.xlsx`,
    };
  }

  private async summary(
    filters: ReportFilters,
    window: ReportWindow,
    staff: StaffPrincipal,
  ): Promise<SummaryLine[]> {
    const lines: SummaryLine[] = [
      ['From', { day: window.from }],
      ['To', { day: window.to }],
    ];
    if (filters.category || filters.brand) {
      const { categories, brands } = await this.data.options();
      const named = (list: { id: string; name: string }[], id: string) =>
        list.find((item) => item.id === id)?.name ?? 'Unknown';
      if (filters.category) {
        lines.push(['Category', named(categories, filters.category)]);
      }
      if (filters.brand) lines.push(['Brand', named(brands, filters.brand)]);
    }
    if (filters.product) {
      const product = await this.data.product(window, filters.product);
      lines.push(['Product', product?.name ?? 'Unknown']);
    }
    if (filters.registeredFrom) {
      lines.push(['Registered from', { day: filters.registeredFrom }]);
    }
    if (filters.registeredTo) {
      lines.push(['Registered to', { day: filters.registeredTo }]);
    }
    const [figures] = (await this.data.figures(window, filters)).filter(
      (row) => row.current,
    );
    lines.push(
      [
        narrowsProducts(filters) ? 'Sales of these products ETB' : 'Sales ETB',
        { money: Number(figures?.sales ?? 0) },
      ],
      ['Orders', figures?.orders ?? 0],
      ['Paid orders', figures?.paidOrders ?? 0],
      ['Units sold', figures?.units ?? 0],
      ['Buyers', figures?.buyers ?? 0],
      ['Exported by', await this.data.staffName(staff.staffId)],
      ['Exported at', { at: new Date() }],
    );
    return lines;
  }

  private read(
    name: ReportName,
    filters: ReportFilters,
    window: ReportWindow,
    permissions: Permissions,
    limit: number,
    offset: number,
    choice?: TableChoice,
  ) {
    const definition = REPORT_TABLES[name];
    const context: ReportContext = {
      window,
      filters,
      show: choice?.show ?? 'all',
      showCustomers: permissions.has('orders.read'),
    };
    return this.data.table(definition, context, {
      ...sorting(definition, choice),
      q: choice?.q,
      limit,
      offset,
    });
  }

  private async window(filters: ReportFilters): Promise<ReportWindow> {
    return reportWindow(
      filters,
      filters.from ? null : await this.data.firstOrderAt(),
    );
  }
}

const allowed = (permissions: Permissions): ReportName[] =>
  REPORT_NAMES.filter((name) => {
    const { permission } = REPORT_TABLES[name];
    return !permission || permissions.has(permission);
  });

/** Only a column of the report can be sorted by. */
function sorting(
  definition: ReportDefinition,
  choice?: { sort?: string; dir?: 'asc' | 'desc' },
) {
  const column = definition.columns.find((item) => item.key === choice?.sort);
  if (!column) {
    return { sort: definition.sort.key, dir: definition.sort.dir };
  }
  const usual = column.kind === 'text' ? 'asc' : 'desc';
  return { sort: column.key, dir: choice?.dir ?? usual } as const;
}
