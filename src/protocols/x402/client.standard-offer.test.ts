import { bootstrap } from "../../index";
import { X402Client } from "./client";

const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const USDC_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

function offer(network: string) {
  return {
    scheme: "exact",
    network,
    amount: "10000",
    asset: USDC_SEPOLIA,
    payTo: PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { name: "USDC", version: "2" },
  };
}

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("X402Client reads standard x402 offers", () => {
  const realFetch = global.fetch;
  beforeAll(() => bootstrap("config/demo.yaml"));
  afterEach(() => {
    global.fetch = realFetch;
  });

  test("v2: offers in a base64 PAYMENT-REQUIRED header", async () => {
    const body = { x402Version: 2, accepts: [offer("solana:x"), offer("eip155:84532")] };
    global.fetch = jest.fn().mockResolvedValue(
      respond(402, { error: "Payment required" }, {
        "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(body)).toString("base64"),
      }),
    ) as unknown as typeof fetch;

    const details = await new X402Client().discoverPaymentRequirements("https://seller.example/x");
    expect(details?.payTo).toBe(PAY_TO);
    expect(details?.network).toBe("base-sepolia");
    expect(details?.maxAmountRequired).toBe("10000");
    expect(details?.asset).toBe(USDC_SEPOLIA);
  });

  test("v1: offers in a body accepts array", async () => {
    global.fetch = jest.fn().mockResolvedValue(
      respond(402, { x402Version: 1, accepts: [{ ...offer("base-sepolia"), maxAmountRequired: "10000" }] }),
    ) as unknown as typeof fetch;

    const details = await new X402Client().discoverPaymentRequirements("https://seller.example/x");
    expect(details?.payTo).toBe(PAY_TO);
    expect(details?.maxAmountRequired).toBe("10000");
  });

  test("the bot's own legacy shape still parses", async () => {
    const legacy = { scheme: "exact", network: "base-sepolia", maxAmountRequired: "1000000", payTo: PAY_TO, asset: "USDC" };
    global.fetch = jest.fn().mockResolvedValue(
      respond(402, { error: "Payment Required", accepts: legacy }, {
        "X-PAYMENT": Buffer.from(JSON.stringify(legacy)).toString("base64"),
      }),
    ) as unknown as typeof fetch;

    const details = await new X402Client().discoverPaymentRequirements("https://seller.example/x");
    expect(details?.payTo).toBe(PAY_TO);
    expect(details?.maxAmountRequired).toBe("1000000");
  });
});
