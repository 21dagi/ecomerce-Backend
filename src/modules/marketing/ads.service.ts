import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { addisToday } from '../../common/time/addis-today.js';
import { writeAudit } from '../../common/audit/write-audit.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { AdsRepository } from './ads.repository.js';
import type { PatchAdBody, UpsertAdBody } from './dto/upsert-ad.body.js';

@Injectable()
export class AdsService {
  constructor(private readonly ads: AdsRepository) {}

  async listPublic() {
    const today = addisToday();
    const items = (await this.ads.listAll())
      .filter((ad) => isLive(ad, today))
      .map(mapPublic);
    return { items };
  }

  async listAdmin() {
    return { items: (await this.ads.listAll()).map(mapAdmin) };
  }

  async create(body: UpsertAdBody, meta: StaffWriteMeta) {
    await this.assertLiveImage(body.status ?? 'draft', body.imageMediaId, body.imageUrl);
    return this.ads.transaction(async (tx) => {
      const sort = body.sort ?? (await this.ads.nextSort(tx));
      try {
        const row = await this.ads.insert(tx, valuesOf(body, sort, meta.staffUserId));
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'ad.create',
          entity: 'hero_ad',
          entityId: row.id,
          after: mapAdmin(row),
          ip: meta.ip,
        });
        return { ad: mapAdmin(row) };
      } catch (error) {
        throw uniqueOr(error);
      }
    });
  }

  async patch(id: string, body: PatchAdBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    const nextStatus = body.status ?? existing.status;
    const mediaId =
      body.imageMediaId === undefined ? existing.imageMediaId : body.imageMediaId;
    const imageUrl = body.imageUrl ?? existing.imageUrl ?? '';
    await this.assertLiveImage(nextStatus, mediaId, imageUrl);
    return this.ads.transaction(async (tx) => {
      try {
        const row = await this.ads.update(tx, id, {
          ...patchValues(body),
          imageMediaId: mediaId,
        });
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'ad.update',
          entity: 'hero_ad',
          entityId: id,
          before: mapAdmin(existing),
          after: row ? mapAdmin(row) : null,
          ip: meta.ip,
        });
        return { ad: mapAdmin(row!) };
      } catch (error) {
        throw uniqueOr(error);
      }
    });
  }

  async duplicate(id: string, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    return this.ads.transaction(async (tx) => {
      const sort = await this.ads.nextSort(tx);
      const row = await this.ads.insert(tx, {
        name: `${existing.name} copy`,
        kicker: existing.kicker,
        headline: existing.headline,
        body: existing.body,
        buttonLabel: existing.buttonLabel,
        href: existing.href,
        imageMediaId: existing.imageMediaId,
        imageUrl: existing.imageUrl,
        status: 'draft',
        sortOrder: sort,
        startsOn: existing.startsOn,
        endsOn: existing.endsOn,
        createdBy: meta.staffUserId,
      });
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'ad.duplicate',
        entity: 'hero_ad',
        entityId: row.id,
        after: mapAdmin(row),
        ip: meta.ip,
      });
      return { ad: mapAdmin(row) };
    });
  }

  async reorder(ids: string[], meta: StaffWriteMeta) {
    return this.ads.transaction(async (tx) => {
      for (const [index, id] of ids.entries()) {
        await this.ads.update(tx, id, { sortOrder: -(index + 1) });
      }
      for (const [index, id] of ids.entries()) {
        await this.ads.update(tx, id, { sortOrder: index + 1 });
      }
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'ad.reorder',
        entity: 'hero_ad',
        entityId: ids[0]!,
        after: { ids },
        ip: meta.ip,
      });
      return this.listAdmin();
    });
  }

  async remove(id: string, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    await this.ads.transaction(async (tx) => {
      await this.ads.remove(tx, id);
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'ad.delete',
        entity: 'hero_ad',
        entityId: id,
        before: mapAdmin(existing),
        ip: meta.ip,
      });
    });
  }

  private async require(id: string) {
    const row = await this.ads.find(id);
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That ad was not found.');
    }
    return row;
  }

  private async assertLiveImage(
    status: string,
    mediaId: string | null | undefined,
    imageUrl: string | null | undefined,
  ) {
    if (status !== 'live') return;
    if (mediaId) {
      const media = await this.ads.media(mediaId);
      if (!media?.hasAlpha) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          'A live ad needs a PNG or WebP image with transparency.',
        );
      }
      return;
    }
    if (!imageUrl) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'A live ad needs an image.',
      );
    }
  }
}

function isLive(
  ad: { status: string; startsOn: string | null; endsOn: string | null },
  today: string,
) {
  if (ad.status !== 'live') return false;
  if (ad.startsOn && ad.startsOn > today) return false;
  if (ad.endsOn && ad.endsOn < today) return false;
  return true;
}

function emptyDate(value: string | undefined) {
  return value ? value : null;
}

function valuesOf(body: UpsertAdBody, sort: number, staffUserId: string) {
  return {
    name: body.name,
    kicker: body.kicker ?? null,
    headline: body.headline,
    body: body.body ?? null,
    buttonLabel: body.buttonLabel ?? null,
    href: body.href ?? null,
    imageMediaId: body.imageMediaId ?? null,
    imageUrl: body.imageUrl ?? null,
    status: body.status ?? 'draft',
    sortOrder: sort,
    startsOn: emptyDate(body.startsOn),
    endsOn: emptyDate(body.endsOn),
    createdBy: staffUserId,
  };
}

function patchValues(body: PatchAdBody) {
  return {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.kicker !== undefined ? { kicker: body.kicker } : {}),
    ...(body.headline !== undefined ? { headline: body.headline } : {}),
    ...(body.body !== undefined ? { body: body.body } : {}),
    ...(body.buttonLabel !== undefined ? { buttonLabel: body.buttonLabel } : {}),
    ...(body.href !== undefined ? { href: body.href } : {}),
    ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl } : {}),
    ...(body.status !== undefined ? { status: body.status } : {}),
    ...(body.sort !== undefined ? { sortOrder: body.sort } : {}),
    ...(body.startsOn !== undefined ? { startsOn: emptyDate(body.startsOn) } : {}),
    ...(body.endsOn !== undefined ? { endsOn: emptyDate(body.endsOn) } : {}),
  };
}

function mapPublic(ad: {
  id: string;
  name: string;
  kicker: string | null;
  headline: string;
  body: string | null;
  buttonLabel: string | null;
  href: string | null;
  imageUrl: string | null;
  sortOrder: number;
}) {
  return {
    id: ad.id,
    name: ad.name,
    kicker: ad.kicker ?? '',
    headline: ad.headline,
    body: ad.body ?? '',
    buttonLabel: ad.buttonLabel ?? '',
    href: ad.href ?? '/market',
    image: ad.imageUrl ?? '',
    sort: ad.sortOrder,
  };
}

function mapAdmin(ad: {
  id: string;
  name: string;
  kicker: string | null;
  headline: string;
  body: string | null;
  buttonLabel: string | null;
  href: string | null;
  imageMediaId: string | null;
  imageUrl: string | null;
  status: string;
  sortOrder: number;
  startsOn: string | null;
  endsOn: string | null;
  updatedAt: Date;
}) {
  return {
    id: ad.id,
    name: ad.name,
    kicker: ad.kicker ?? '',
    headline: ad.headline,
    body: ad.body ?? '',
    buttonLabel: ad.buttonLabel ?? '',
    href: ad.href ?? '',
    imageMediaId: ad.imageMediaId,
    image: ad.imageUrl ?? '',
    status: ad.status,
    sort: ad.sortOrder,
    startsOn: ad.startsOn ?? '',
    endsOn: ad.endsOn ?? '',
    updatedAt: ad.updatedAt.toISOString(),
  };
}

function uniqueOr(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      ErrorCode.CONFLICT,
      HttpStatus.CONFLICT,
      'That sort order is already used.',
    );
  }
  throw error;
}
