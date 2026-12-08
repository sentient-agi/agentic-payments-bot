// Modified in this fork to add the vet402 pre-payment check (see README).
//
// x402 prices are in the asset's atomic units ("10000" is 0.01 USDC). The
// vet402 check takes a USD amount, so convert before passing it on.

const SIX_DECIMAL_USD = new Set([
  "USDC",
  "USDT",
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC on Base
  "0x036cbd53842c5426634e7929541ec2318f3dcf7e", // USDC on base-sepolia
]);

/** USD value of an x402 price. Unknown assets are not converted, so the check sees the larger number. */
export function x402AmountUsd(atomic: string | number | undefined, asset: string | undefined): number {
  const raw = Number(atomic ?? 0);
  if (!Number.isFinite(raw) || raw < 0) return Number.POSITIVE_INFINITY;
  const key = (asset ?? "USDC").toLowerCase();
  const known = SIX_DECIMAL_USD.has(key) || SIX_DECIMAL_USD.has(key.toUpperCase());
  return known ? raw / 1_000_000 : raw;
}
