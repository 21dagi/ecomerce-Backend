import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database } from '../../database/database.client.js';
import { deliveryOrigins } from '../../database/schema/index.js';
import { placeSearchText } from './place-text.js';

const BATCH = 2_000;
const COLUMNS = 'key\tname\tname_am\taliases\tkind\tarea\tlat\tlng\timportance';
/** Bole Dembel. Staff can move it in the admin. */
const FIRST_ORIGIN = { name: 'Bole Dembel', lat: 9.0054, lng: 38.7672 };

export interface PlaceFileRow {
  key: string;
  name: string;
  name_am: string | null;
  aliases: string[];
  kind: string;
  area: string | null;
  lat: number;
  lng: number;
  importance: number;
  search_text: string;
}

/** Reads `places.tsv.gz`, made by `tools/maps/prepare.py`. */
export async function readPlaceFile(path: string): Promise<PlaceFileRow[]> {
  const [header, ...lines] = gunzipSync(await readFile(path))
    .toString('utf8')
    .trimEnd()
    .split('\n');
  if (header !== COLUMNS) throw new Error(`${path} is not a places file`);
  return lines.map((line) => {
    const [key, name, nameAm, others, kind, area, lat, lng, importance] =
      line.split('\t') as string[];
    const aliases = others ? others.split('|') : [];
    return {
      key: key!,
      name: name!,
      name_am: nameAm || null,
      aliases,
      kind: kind!,
      area: area || null,
      lat: Number(lat),
      lng: Number(lng),
      importance: Number(importance),
      search_text: placeSearchText([name!, nameAm!, ...aliases]),
    };
  });
}

/**
 * Brings the places up to date with a file. What staff added, corrected or hid
 * stays. Distances of places that did not move stay too.
 */
export async function loadPlaces(db: Database, rows: PlaceFileRow[]) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      create temp table loaded (
        key text primary key, name text, name_am text, aliases text[],
        kind place_kind, area text, lat float8, lng float8,
        importance smallint, search_text text
      ) on commit drop
    `);
    for (let start = 0; start < rows.length; start += BATCH) {
      const batch = JSON.stringify(rows.slice(start, start + BATCH));
      await tx.execute(sql`
        insert into loaded
        select * from jsonb_populate_recordset(null::loaded, ${batch}::jsonb)
      `);
    }
    await tx.execute(sql`
      delete from place_distances d using places p, loaded l
      where d.place_id = p.id and p.source_key = l.key and not p.edited
        and (p.lat <> l.lat or p.lng <> l.lng)
    `);
    const removed = sqlRows(
      await tx.execute(sql`
        delete from places p
        where p.source_key is not null and not p.edited
          and not exists (select 1 from loaded l where l.key = p.source_key)
        returning p.id
      `),
    ).length;
    await tx.execute(sql`
      insert into places
        (source_key, name, name_am, aliases, kind, area, lat, lng, importance, search_text)
      select key, name, name_am, aliases, kind, area, lat, lng, importance, search_text
      from loaded
      on conflict (source_key) do update set
        name = excluded.name, name_am = excluded.name_am,
        aliases = excluded.aliases, kind = excluded.kind, area = excluded.area,
        lat = excluded.lat, lng = excluded.lng,
        importance = excluded.importance, search_text = excluded.search_text,
        updated_at = now()
      where not places.edited
    `);
    const origins = await tx.$count(deliveryOrigins);
    if (origins === 0) await tx.insert(deliveryOrigins).values(FIRST_ORIGIN);
    return { loaded: rows.length, removed, originAdded: origins === 0 };
  });
}
