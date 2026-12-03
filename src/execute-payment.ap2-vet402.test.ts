import fs from "fs";
import { bootstrap, executePayment } from "./index";
import { getTransactionById } from "./db/transactions";
import { AP2Client } from "./protocols/ap2/client";
import { setVet402CheckForTests } from "./protocols/vet402/vet402-check-url";

const BLOCK_URL =
  "https://market.datapackvibe.com/x402/assistant-ib26-weather-10-187";

describe("executePayment AP2 vet402", () => {
  beforeAll(() => {
    for (const suffix of ["", "-wal", "-shm"]) {
      fs.rmSync(`./data/vet402-jest.db${suffix}`, { force: true });
    }
    bootstrap("config/demo.yaml");
  });

  afterEach(() => {
    setVet402CheckForTests(null);
    jest.restoreAllMocks();
  });

  test("AP2 BLOCK skips mandate signature", async () => {
    const sign = jest.spyOn(AP2Client.prototype, "requestMandateSignature");
    setVet402CheckForTests(
      jest.fn().mockResolvedValue({
        recommendation: "BLOCK",
        reasonCodes: ["payee_recommendation_block"],
        verifiedTerms: null,
        resourceId: "res-ap2",
        evidenceUrl: "https://vet402.com/observatory/e/res-ap2",
        retrievedAt: new Date().toISOString(),
        scoredAt: new Date().toISOString(),
      }),
    );

    const result = await executePayment(
      {
        protocol: "ap2",
        action: "pay",
        amount: "1",
        currency: "USDC",
        recipient: BLOCK_URL,
        gateway: "ap2",
      },
      "web_api",
    );
    const stored = getTransactionById(result.tx.id);

    expect(result.success).toBe(false);
    expect(result.error).toBe("vet402 blocked AP2 mandate signing");
    expect(stored?.status).toBe("failed");
    expect(sign).not.toHaveBeenCalled();
  });
});
