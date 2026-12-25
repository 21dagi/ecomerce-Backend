import { describe, expect, it } from 'vitest';
import {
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
        paymentMethod: 'CHAPA',
      }),
    ).toBe(true);
    expect(
      canConfirm({
        stage: 'new',
        paymentStatus: 'pending',
        paymentMethod: 'CHAPA',
      }),
    ).toBe(false);
    expect(
      canConfirm({
        stage: 'confirmed',
        paymentStatus: 'success',
        paymentMethod: 'CHAPA',
      }),
    ).toBe(false);
    expect(
      canConfirm({
        stage: 'new',
        paymentStatus: 'pending',
        paymentMethod: 'COD',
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
    expect(isTrackable({ paymentStatus: 'success', stage: 'packed' })).toBe(
      true,
    );
    expect(isTrackable({ paymentStatus: 'success', stage: 'cancelled' })).toBe(
      false,
    );
    expect(isTrackable({ paymentStatus: 'pending', stage: 'new' })).toBe(false);
  });
});
