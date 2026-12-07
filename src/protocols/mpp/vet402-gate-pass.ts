const passed = new Set<string>();

export function markMppVet402GatePassed(invoiceId: string): void {
  passed.add(invoiceId);
}

export function consumeMppVet402GatePassed(invoiceId: string): boolean {
  if (!passed.has(invoiceId)) return false;
  passed.delete(invoiceId);
  return true;
}

/** Clears earlier pass marks so jest runs that reuse an invoice id start clean. */
export function clearMppVet402GateForTests(): void {
  passed.clear();
}
