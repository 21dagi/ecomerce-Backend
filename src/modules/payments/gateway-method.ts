/** Chapa hosted checkout covers Chapa, Telebirr, and CBE Birr. */
export function isChapaGatewayMethod(method: string): boolean {
  return method === 'CHAPA' || method === 'TELEBIRR' || method === 'CBE';
}
