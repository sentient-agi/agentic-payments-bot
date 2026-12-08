import fs from "fs";
import { bootstrap, executePayment } from "./index";
import { retrieveAndDecrypt } from "./kms/aws-kms";
import { MPPClient } from "./protocols/mpp/client";
import { setPayOrRefuseForTests } from "./protocols/x402/vet402-pay-or-refuse";
import { setVet402CheckForTests } from "./protocols/vet402/vet402-check-url";
import * as gate from "./protocols/mpp/vet402-gate-pass";
import type { MPPInvoice, MPPQuote } from "./protocols/mpp/types";

jest.mock("./kms/aws-kms", () => ({
  retrieveAndDecrypt: jest.fn(),
}));

const HARDHAT_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const quote: MPPQuote = {
  mpp_version: "1.0",
  quote_id: "q-vet402",
  merchant_id: "merchant",
  amount: "1.00",
  currency: "USDC",
  accepted_rails: ["x402", "stripe"],
  network: "base",
  asset: "USDC",
  pay_to: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
};

function invoice(rail: MPPInvoice["rail"]): MPPInvoice {
  return {
    mpp_version: "1.0",
    invoice_id: rail === "x402" ? "inv-allow" : "inv-block",
    quote_id: quote.quote_id,
    merchant_id: quote.merchant_id,
    amount: "1.00",
    currency: "USDC",
    rail,
    network: "base",
    asset: "USDC",
    pay_to: quote.pay_to,
    created_at: new Date().toISOString(),
    expires_at: quote.expires_at,
    resource: "https://merchant.example/resource",
    metadata: { mpp_base: "http://127.0.0.1:9/mpp" },
  };
}

describe("executePayment MPP vet402", () => {
  beforeAll(() => {
    for (const suffix of ["", "-wal", "-shm"]) {
      fs.rmSync(`./data/vet402-jest.db${suffix}`, { force: true });
    }
    bootstrap("config/demo.yaml");
  });

  beforeEach(() => {
    gate.clearMppVet402GateForTests();
    (retrieveAndDecrypt as jest.Mock).mockReset();
    (retrieveAndDecrypt as jest.Mock).mockResolvedValue(HARDHAT_KEY);
    setPayOrRefuseForTests(null);
    setVet402CheckForTests(null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("MPP x402 ALLOW reaches settleInvoice once", async () => {
    const inv = invoice("x402");
    jest.spyOn(MPPClient.prototype, "requestQuote").mockResolvedValue(quote);
    jest.spyOn(MPPClient.prototype, "createInvoice").mockResolvedValue(inv);
    const settle = jest.spyOn(MPPClient.prototype, "settleInvoice");
    const consume = jest.spyOn(gate, "consumeMppVet402GatePassed");
    const fetchMock = jest.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/settle")) {
        return new Response(
          JSON.stringify({
            mpp_version: "1.0",
            receipt_id: "rcpt-allow",
            invoice_id: inv.invoice_id,
            status: "settled",
            rail: "x402",
            amount: "1.00",
            currency: "USDC",
            verified: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const payOrRefuse = jest.fn();
    setPayOrRefuseForTests(payOrRefuse);
    setVet402CheckForTests(
      jest.fn().mockResolvedValue({
        recommendation: "ALLOW",
        reasonCodes: [],
        verifiedTerms: null,
        resourceId: "res-allow",
        evidenceUrl: "https://vet402.com/observatory/e/res-allow",
        retrievedAt: new Date().toISOString(),
        scoredAt: new Date().toISOString(),
      }),
    );

    const result = await executePayment(
      {
        protocol: "mpp",
        action: "pay",
        amount: "1",
        currency: "USDC",
        recipient: "https://merchant.example/mpp",
        gateway: "mpp",
        network: "base",
      },
      "web_api",
    );

    expect(result.success).toBe(true);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledWith(inv.invoice_id);
    expect(consume).toHaveReturnedWith(true);
    expect(gate.consumeMppVet402GatePassed(inv.invoice_id)).toBe(false);
    // Only settleInvoice signs. The check path never pays the resource itself.
    expect(payOrRefuse).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  test("MPP x402 BLOCK skips settle", async () => {
    const inv = invoice("x402");
    jest.spyOn(MPPClient.prototype, "requestQuote").mockResolvedValue(quote);
    jest.spyOn(MPPClient.prototype, "createInvoice").mockResolvedValue(inv);
    const settle = jest.spyOn(MPPClient.prototype, "settleInvoice");
    setVet402CheckForTests(
      jest.fn().mockResolvedValue({
        recommendation: "BLOCK",
        reasonCodes: ["payee_recommendation_block"],
        verifiedTerms: null,
        resourceId: "res-block",
        evidenceUrl: "https://vet402.com/observatory/e/res-block",
        retrievedAt: new Date().toISOString(),
        scoredAt: new Date().toISOString(),
      }),
    );

    const result = await executePayment(
      {
        protocol: "mpp",
        action: "pay",
        amount: "1",
        currency: "USDC",
        recipient: "https://merchant.example/mpp",
        gateway: "mpp",
        network: "base",
      },
      "web_api",
    );

    expect(result.success).toBe(false);
    expect(settle).toHaveBeenCalledTimes(0);
    expect(retrieveAndDecrypt).not.toHaveBeenCalled();
  });

  test("MPP non-x402 BLOCK skips settle", async () => {
    const inv = invoice("stripe");
    jest.spyOn(MPPClient.prototype, "requestQuote").mockResolvedValue(quote);
    jest.spyOn(MPPClient.prototype, "createInvoice").mockResolvedValue(inv);
    const settle = jest.spyOn(MPPClient.prototype, "settleInvoice");
    setVet402CheckForTests(
      jest.fn().mockResolvedValue({
        recommendation: "BLOCK",
        reasonCodes: ["payee_recommendation_block"],
        verifiedTerms: null,
        resourceId: "res-block",
        evidenceUrl: "https://vet402.com/observatory/e/res-block",
        retrievedAt: new Date().toISOString(),
        scoredAt: new Date().toISOString(),
      }),
    );

    const result = await executePayment(
      {
        protocol: "mpp",
        action: "pay",
        amount: "1",
        currency: "USDC",
        recipient: "https://merchant.example/mpp",
        gateway: "mpp",
      },
      "web_api",
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe("vet402 check blocked settle");
    expect(settle).toHaveBeenCalledTimes(0);
  });
});
