const passed = new Set<string>();

export function markMppVet402GatePassed(invoiceId: string): void {
  passed.add(invoiceId);
}

export function consumeMppVet402GatePassed(invoiceId: string): boolean {
  if (!passed.has(invoiceId)) return false;
  passed.delete(invoiceId);
  return true;
}

/** jest が invoice id を共有しても前の印が残らないようにする。 */
export function clearMppVet402GateForTests(): void {
  passed.clear();
}
