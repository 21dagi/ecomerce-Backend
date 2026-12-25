import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { describeError } from '../../common/errors/describe-error.js';
import { MEDIA_UPLOADED, type MediaUploadedEvent } from './media.events.js';

/** Side effects after a confirmed upload. Failures stay here; the object already exists. */
@Injectable()
export class MediaListeners {
  private readonly logger = new Logger(MediaListeners.name);

  @OnEvent(MEDIA_UPLOADED, { async: true })
  onMediaUploaded(event: MediaUploadedEvent): void {
    try {
      if (event.kind === 'product' || event.kind === 'ad') {
        this.logger.debug(
          `media.optimize queued for ${event.kind} ${event.id}`,
        );
      }
    } catch (error) {
      this.logger.warn(`media.uploaded ${event.id}: ${describeError(error)}`);
    }
  }
}
