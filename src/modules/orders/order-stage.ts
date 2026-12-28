export type OrderStage =
  | 'new'
  | 'confirmed'
  | 'packed'
  | 'dispatched'
  | 'delivered'
  | 'cancelled';

export type FulfillmentType = 'Delivery' | 'In-store pickup';

export function canConfirm(input: {
  stage: OrderStage;
  paymentStatus: string;
  paymentTiming: 'pre' | 'post';
}): boolean {
  if (input.stage !== 'new') return false;
  return input.paymentStatus === 'success' || input.paymentTiming === 'post';
}

export function canPack(stage: OrderStage): boolean {
  return stage === 'confirmed';
}

export function canDispatch(
  stage: OrderStage,
  fulfillmentType: FulfillmentType,
): boolean {
  return stage === 'packed' && fulfillmentType === 'Delivery';
}

export function canDeliver(
  stage: OrderStage,
  fulfillmentType: FulfillmentType,
): boolean {
  return (
    stage === 'dispatched' ||
    (stage === 'packed' && fulfillmentType === 'In-store pickup')
  );
}

export function canMarkNotDelivered(stage: OrderStage): boolean {
  return stage === 'dispatched';
}

export function canCancel(stage: OrderStage): boolean {
  return stage === 'new' || stage === 'confirmed' || stage === 'packed';
}

export function canEditDelivery(stage: OrderStage): boolean {
  return stage === 'new' || stage === 'confirmed' || stage === 'packed';
}

export function canRequestRefund(input: {
  stage: OrderStage;
  paymentStatus: string;
  hasOpenOrCompletedRefund: boolean;
}): boolean {
  if (input.hasOpenOrCompletedRefund) return false;
  if (input.paymentStatus !== 'success') return false;
  return input.stage !== 'new' && input.stage !== 'cancelled';
}

/** Cash of a pay on delivery order that staff handed over but did not record. */
export function canCollectCash(input: {
  stage: OrderStage;
  paymentStatus: string;
  paymentTiming: 'pre' | 'post';
}): boolean {
  return (
    input.stage === 'delivered' &&
    input.paymentTiming === 'post' &&
    input.paymentStatus !== 'success'
  );
}

export function isTrackable(input: {
  paymentStatus: string;
  paymentTiming: 'pre' | 'post';
  stage: OrderStage;
}): boolean {
  if (input.stage === 'cancelled') return false;
  return input.paymentStatus === 'success' || input.paymentTiming === 'post';
}
