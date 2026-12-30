import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import { MediaService } from '../media/media.service.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type {
  CreateFeedbackBody,
  PatchFeedbackBody,
  StartPhotoBody,
} from './dto/feedback.body.js';
import type { ListFeedbackQuery } from './dto/list-feedback.query.js';
import { FeedbackRepository, type FeedbackRow } from './feedback.repository.js';

@Injectable()
export class FeedbackService {
  constructor(
    private readonly feedback: FeedbackRepository,
    private readonly media: MediaService,
  ) {}

  startPhoto(body: StartPhotoBody, customerId: string) {
    return this.media.startPrivateUpload('feedback', body, {
      kind: 'customer',
      id: customerId,
    });
  }

  async create(body: CreateFeedbackBody, customerId: string | null) {
    // A bot gets the same answer as a person, so it does not learn to adapt.
    if (body.website) return { received: true };

    const phone = body.phone ? normalizeEtPhone(body.phone) : null;
    if (body.phone && !phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Use an Ethiopian mobile, for example 0911234567.',
      );
    }
    if (body.photoId) {
      if (!customerId) {
        throw new AppError(
          ErrorCode.AUTH_REQUIRED,
          HttpStatus.UNAUTHORIZED,
          'Sign in to add a photo.',
        );
      }
      await this.media.requirePrivateUpload('feedback', body.photoId, {
        kind: 'customer',
        id: customerId,
      });
    }
    await this.feedback.insert({
      customerId,
      phone,
      rating: body.rating,
      topic: body.topic,
      message: body.message,
      pagePath: body.page ?? null,
      photoMediaId: body.photoId ?? null,
    });
    return { received: true };
  }

  async list(query: ListFeedbackQuery) {
    const { items, counts, average } = await this.feedback.list(query);
    return {
      items: items.map(mapFeedback),
      page: query.page,
      pageSize: query.pageSize,
      total: query.status ? counts[query.status] : counts.all,
      counts,
      averageRating: average,
    };
  }

  async patch(id: string, body: PatchFeedbackBody, meta: StaffWriteMeta) {
    if (!(await this.feedback.update(id, body, meta))) throw notFound();
    return { feedback: mapFeedback(await this.require(id)) };
  }

  async photo(id: string) {
    const { feedback } = await this.require(id);
    if (!feedback.photoMediaId) throw notFound();
    return this.media.signedPrivateUpload('feedback', feedback.photoMediaId);
  }

  private async require(id: string): Promise<FeedbackRow> {
    const row = await this.feedback.find(id);
    if (!row) throw notFound();
    return row;
  }
}

function notFound() {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That feedback was not found.',
  );
}

function mapFeedback({ feedback, customer, handledBy }: FeedbackRow) {
  return {
    id: feedback.id,
    rating: feedback.rating,
    topic: feedback.topic,
    message: feedback.message,
    page: feedback.pagePath,
    hasPhoto: feedback.photoMediaId !== null,
    status: feedback.status,
    note: feedback.staffNote ?? '',
    handledBy,
    /** Null: the visitor was not signed in. */
    customer: customer && {
      id: customer.id,
      name: customer.name,
      email: customer.email,
    },
    /** The number given in the form, or the one in the account. */
    phone: feedback.phone ?? customer?.phone ?? null,
    createdAt: feedback.createdAt.toISOString(),
    resolvedAt: feedback.resolvedAt?.toISOString() ?? null,
  };
}
