import fs from "fs";
import { bootstrap, executePayment } from "./index";
import { getTransactionById } from "./db/transactions";
import { retrieveAndDecrypt } from "./kms/aws-kms";
import { X402Client, X402PaymentDetails } from "./protocols/x402/client";
import {
  setPayForTests,
  setPayOrRefuseForTests,
} from "./protocols/x402/vet402-pay-or-refuse";

jest.mock("./kms/aws-kms", () => ({
  retrieveAndDecrypt: jest.fn(),
}));

const BLOCK_URL = "https://seller.example/x402/weather";
const OTHER_URL = "https://seller.example/x402/news";
const SELF_URL = "http://127.0.0.1:3402/api/v1/x402/premium/data";
const PAYEE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

function details(resource: string): X402PaymentDetails {
  return {
    scheme: "exact",
    network: "base-sepolia",
    maxAmountRequired: "1000000",
    resource,
    description: "fixture",
    mimeType: "application/json",
    payTo: PAYEE,
    maxTimeoutSeconds: 60,
    asset: "USDC",
  };
}

function intent(recipient: string) {
  return {
    protocol: "x402" as const,
    action: "pay" as const,
    amount: "1",
    currency: "USDC",
    recipient,
    gateway: "x402" as const,
    network: "base-sepolia",
  };
}

describe("executePayment vet402 x402", () => {
  beforeAll(() => {
    for (const suffix of ["", "-wal", "-shm"]) {
      fs.rmSync(`./data/vet402-jest.db${suffix}`, { force: true });
    }
    bootstrap("config/demo.yaml");
  });

  beforeEach(() => {
    (retrieveAndDecrypt as jest.Mock).mockReset();
    setPayForTests(null);
    setPayOrRefuseForTests(null);
  });

  test("executePayment x402 BLOCK (dryRun false): retrieveAndDecrypt 0", async () => {
    jest
      .spyOn(X402Client.prototype, "discoverPaymentRequirements")
      .mockResolvedValue(details(BLOCK_URL));
    const payOrRefuse = jest.fn().mockResolvedValue({
      status: "refused",
      signed: false,
      txHash: null,
      rail: "evm",
      attested: false,
      nonce: null,
      challenge: null,
      stored: false,
      storeError: null,
      svmTransaction: null,
      decision: { recommendation: "REFUSE", reason_codes: ["payee_recommendation_block"] },
    });
    setPayOrRefuseForTests(payOrRefuse);

    const result = await executePayment(intent(BLOCK_URL), "web_api");
    const stored = getTransactionById(result.tx.id);

    expect(result.dryRun).toBe(false);
    expect(result.success).toBe(false);
    expect(result.error).toBe("vet402 refused before signing");
    expect(stored?.status).toBe("failed");
    expect(retrieveAndDecrypt).not.toHaveBeenCalled();
    expect(payOrRefuse).toHaveBeenCalledTimes(1);
    expect(payOrRefuse.mock.calls[0][0].policy).toEqual({ requireVet402Allow: true });
    expect(payOrRefuse.mock.calls[0][0].payee).toBe(PAYEE);
    // maxAmountRequired "1000000" is 1 USDC in atomic units, not one million dollars.
    expect(payOrRefuse.mock.calls[0][0].amountUsd).toBe(1);
  });

  test("executePayment x402 ALLOW: self paywall + pay_fn_allow_unknown", async () => {
    jest
      .spyOn(X402Client.prototype, "discoverPaymentRequirements")
      .mockResolvedValue(details(SELF_URL));
    const pay = jest.fn().mockResolvedValue({
      status: "paid",
      txHash: "0x" + "11".repeat(32),
      signed: true,
      response: null,
      recommendation: "ALLOW",
      reasonCodes: ["resource_uncatalogued"],
      receipt: null,
    });
    const payOrRefuse = jest.fn();
    setPayForTests(pay);
    setPayOrRefuseForTests(payOrRefuse);

    const result = await executePayment(intent(SELF_URL), "web_api");
    const stored = getTransactionById(result.tx.id);

    expect(result.dryRun).toBe(false);
    expect(result.success).toBe(true);
    expect(stored?.status).toBe("executed");
    expect(pay).toHaveBeenCalledTimes(1);
    expect(pay.mock.calls[0][0]).toBe(SELF_URL);
    expect(pay.mock.calls[0][1]).toEqual({ method: "GET" });
    expect(pay.mock.calls[0][2].allowUnknown).toBe(true);
    expect(payOrRefuse).not.toHaveBeenCalled();
    expect(retrieveAndDecrypt).not.toHaveBeenCalled();
  });

  test("executePayment x402 paid without txHash: no second signature", async () => {
    jest
      .spyOn(X402Client.prototype, "discoverPaymentRequirements")
      .mockResolvedValue(details(OTHER_URL));
    setPayOrRefuseForTests(
      jest.fn().mockResolvedValue({
        status: "paid",
        signed: true,
        txHash: null,
        rail: "evm",
        attested: false,
        nonce: null,
        challenge: null,
        stored: false,
        storeError: null,
        svmTransaction: null,
        decision: { recommendation: "ALLOW", reason_codes: [] },
      }),
    );

    const result = await executePayment(intent(OTHER_URL), "web_api");

    expect(result.success).toBe(true);
    expect(retrieveAndDecrypt).not.toHaveBeenCalled();
  });
});
