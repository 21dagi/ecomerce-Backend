/** Fired after a confirmed upload. Listeners must not write catalog rows. */
export const MEDIA_UPLOADED = 'media.uploaded';

export interface MediaUploadedEvent {
  id: string;
  kind: 'brand' | 'category' | 'product' | 'ad';
  objectKey: string;
}
