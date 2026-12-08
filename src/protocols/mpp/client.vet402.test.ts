import fs from "fs";
import { bootstrap } from "../../index";
import { retrieveAndDecrypt } from "../../kms/aws-kms";
import { MPPClient } from "./client";
import { clearMppVet402GateForTests } from "./vet402-gate-pass";
import type { MPPInvoice } from "./types";

jest.mock("../../kms/aws-kms", () => ({
  retrieveAndDecrypt: jest.fn(),
}));

const invoice: MPPInvoice = {
  mpp_version: "1.0",
  invoice_id: "inv-no-mark",
  quote_id: "q",
  merchant_id: "m",
  amount: "1.00",
  currency: "USDC",
  rail: "x402",
  network: "base",
  asset: "USDC",
  pay_to: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
};

describe("MPPClient vet402 gate", () => {
  beforeAll(() => {
    for (const suffix of ["", "-wal", "-shm"]) {
      fs.rmSync(`./data/vet402-jest.db${suffix}`, { force: true });
    }
    bootstrap("config/demo.yaml");
  });

  beforeEach(() => {
    clearMppVet402GateForTests();
    (retrieveAndDecrypt as jest.Mock).mockReset();
  });

  test("buildRailPayload throws without gate mark", async () => {
    const client = new MPPClient();
    const settle = jest.spyOn(MPPClient.prototype, "settleInvoice");
    await expect(
      (
        client as unknown as {
          buildRailPayload: (
            invoice: MPPInvoice,
            rail: "x402",
            options: { walletKeyAlias?: string },
          ) => Promise<unknown>;
        }
      ).buildRailPayload(invoice, "x402", {}),
    ).rejects.toThrow(
      "MPP x402 signing requires vet402 gate pass mark from executeMPPClientPayment",
    );
    expect(settle).not.toHaveBeenCalled();
    expect(retrieveAndDecrypt).not.toHaveBeenCalled();
  });
});
