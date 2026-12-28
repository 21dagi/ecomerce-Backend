import { describe, expect, it } from 'vitest';
import {
  canCollectCash,
  canCancel,
  canConfirm,
  canDeliver,
  canDispatch,
  canEditDelivery,
  canMarkNotDelivered,
  canPack,
  canRequestRefund,
  isTrackable,
} from './order-stage.js';

describe('order stage rules', () => {
  it('confirms only a paid or COD new order', () => {
    expect(
      canConfirm({
        stage: 'new',
        paymentStatus: 'success',
        paymentTiming: 'pre',
      }),
    ).toBe(true);
    expect(
      canConfirm({
        stage: 'new',
        paymentStatus: 'pending',
        paymentTiming: 'pre',
      }),
    ).toBe(false);
    expect(
      canConfirm({
        stage: 'confirmed',
        paymentStatus: 'success',
        paymentTiming: 'pre',
      }),
    ).toBe(false);
    expect(
      canConfirm({
        stage: 'new',
        paymentStatus: 'pending',
        paymentTiming: 'post',
      }),
    ).toBe(true);
  });

  it('keeps pickup on packed until collected', () => {
    expect(canPack('confirmed')).toBe(true);
    expect(canDispatch('packed', 'Delivery')).toBe(true);
    expect(canDispatch('packed', 'In-store pickup')).toBe(false);
    expect(canDeliver('packed', 'In-store pickup')).toBe(true);
    expect(canDeliver('packed', 'Delivery')).toBe(false);
    expect(canDeliver('dispatched', 'Delivery')).toBe(true);
    expect(canMarkNotDelivered('dispatched')).toBe(true);
    expect(canMarkNotDelivered('packed')).toBe(false);
  });

  it('allows cancel and edit only before dispatch', () => {
    expect(canCancel('new')).toBe(true);
    expect(canCancel('packed')).toBe(true);
    expect(canCancel('dispatched')).toBe(false);
    expect(canEditDelivery('confirmed')).toBe(true);
    expect(canEditDelivery('delivered')).toBe(false);
  });

  it('records cash only for delivered, unpaid pay on delivery orders', () => {
    const order = {
      stage: 'delivered',
      paymentStatus: 'pending',
      paymentTiming: 'post',
    } as const;
    expect(canCollectCash(order)).toBe(true);
    expect(canCollectCash({ ...order, stage: 'dispatched' })).toBe(false);
    expect(canCollectCash({ ...order, paymentStatus: 'success' })).toBe(false);
    expect(canCollectCash({ ...order, paymentTiming: 'pre' })).toBe(false);
  });

  it('refunds paid confirmed orders and tracks paid non-cancelled orders', () => {
    expect(
      canRequestRefund({
        stage: 'confirmed',
        paymentStatus: 'success',
        hasOpenOrCompletedRefund: false,
      }),
    ).toBe(true);
    expect(
      canRequestRefund({
        stage: 'new',
        paymentStatus: 'success',
        hasOpenOrCompletedRefund: false,
      }),
    ).toBe(false);
    const paid = { paymentStatus: 'success', paymentTiming: 'pre' } as const;
    expect(isTrackable({ ...paid, stage: 'packed' })).toBe(true);
    expect(isTrackable({ ...paid, stage: 'cancelled' })).toBe(false);
    const unpaid = { paymentStatus: 'pending', stage: 'new' } as const;
    expect(isTrackable({ ...unpaid, paymentTiming: 'pre' })).toBe(false);
    expect(isTrackable({ ...unpaid, paymentTiming: 'post' })).toBe(true);
  });
});
