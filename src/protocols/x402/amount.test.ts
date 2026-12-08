import { x402AmountUsd } from "./amount";

describe("x402AmountUsd", () => {
  test("USDC atomic units become dollars", () => {
    expect(x402AmountUsd("10000", "USDC")).toBe(0.01);
    expect(x402AmountUsd("1000000", "usdc")).toBe(1);
  });

  test("USDC contract addresses on Base and base-sepolia are 6 decimals", () => {
    expect(x402AmountUsd("10000", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toBe(0.01);
    expect(x402AmountUsd("10000", "0x036CbD53842c5426634e7929541eC2318f3dCF7e")).toBe(0.01);
  });

  test("an unknown asset is not converted, so the check sees the larger number", () => {
    expect(x402AmountUsd("10000", "0x0000000000000000000000000000000000000abc")).toBe(10000);
  });

  test("a negative or non-numeric price is infinite", () => {
    expect(x402AmountUsd("-1", "USDC")).toBe(Number.POSITIVE_INFINITY);
    expect(x402AmountUsd("abc", "USDC")).toBe(Number.POSITIVE_INFINITY);
  });
});
