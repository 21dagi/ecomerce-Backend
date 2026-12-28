import { sql, type SQL } from 'drizzle-orm';

export const LOCAL = sql.raw(`at time zone 'Africa/Addis_Ababa'`);

/** Orders paid with Chapa in test mode are not sales. Reports leave them out. */
export const isTest = (alias: string) =>
  sql.raw(`exists (
    select 1 from payments tp
    where tp.order_id = ${alias}.id and tp.method = 'CHAPA'
      and tp.mode = 'test' and tp.status = 'success'
  )`);

/** Raw queries return timestamps as text, so they are written as ISO here. */
export const iso = (column: string) =>
  sql.raw(
    `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
  );

export const localDay = (column: string) =>
  sql.raw(`to_char(${column} at time zone 'Africa/Addis_Ababa', 'YYYY-MM-DD')`);

export const timestamp = (value: Date): SQL =>
  sql`${value.toISOString()}::timestamptz`;
