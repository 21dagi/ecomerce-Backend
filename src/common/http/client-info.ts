import type { NodeRequest } from '@nestjs/platform-node';

const MAX_USER_AGENT_LENGTH = 512;

export interface ClientInfo {
  /** Client address. Read from X-Forwarded-For only when `TRUST_PROXY` trusts the proxy. */
  ip: string | null;
  userAgent: string | null;
}

/** Request metadata stored with sessions, login events and audit rows. */
export function getClientInfo(request: NodeRequest): ClientInfo {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip ?? null,
    userAgent: userAgent ? userAgent.slice(0, MAX_USER_AGENT_LENGTH) : null,
  };
}
