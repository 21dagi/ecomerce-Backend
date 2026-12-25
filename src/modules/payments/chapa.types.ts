export type ChapaSnapshot = {
  event?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  mobile?: string | null;
  currency?: string | null;
  amount?: string | number | null;
  charge?: string | number | null;
  status?: string | null;
  mode?: string | null;
  reference?: string | null;
  failure_reason?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  type?: string | null;
  tx_ref?: string | null;
  payment_method?: string | null;
  customization?: Record<string, unknown> | null;
  meta?: Record<string, unknown> | null;
};

export type ChapaInitializeInput = {
  amountEtb: string;
  txRef: string;
  email?: string | null;
  firstName: string;
  lastName: string;
  phone: string;
  returnUrl: string;
  callbackUrl: string;
};

export type ChapaInitializeResult = {
  checkoutUrl: string;
  raw: Record<string, unknown>;
  httpStatus: number;
};

export type ChapaVerifyResult = {
  snapshot: ChapaSnapshot;
  raw: Record<string, unknown>;
  httpStatus: number;
};
