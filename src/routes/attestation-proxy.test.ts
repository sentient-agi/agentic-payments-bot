import fs from "fs";
import path from "path";
import express from "express";
import YAML from "yaml";
import { bootstrap } from "../index";
import { queryAuditLog } from "../db/audit";
import { registerAttestationRoutes } from "./attestation-proxy";

const realFetch = global.fetch.bind(global);

function writeConfig(name: string, patch: (raw: Record<string, unknown>) => void): string {
  const raw = YAML.parse(fs.readFileSync("config/demo.yaml", "utf8")) as Record<string, unknown>;
  const database = raw.database as { path: string };
  database.path = `./data/${name}.db`;
  patch(raw);
  const file = `./data/${name}.yaml`;
  fs.mkdirSync("./data", { recursive: true });
  fs.writeFileSync(file, YAML.stringify(raw));
  return file;
}

async function listen(app: express.Express): Promise<{ port: number; close: () => Promise<void> }> {
  const server = await new Promise<import("http").Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    port,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe("attestation proxy", () => {
  const artifactDir = path.resolve("artifacts");

  afterEach(() => {
    global.fetch = realFetch;
    fs.rmSync(artifactDir, { recursive: true, force: true });
  });

  test("enabled false does not register the route", async () => {
    const configPath = writeConfig("attest-off", (raw) => {
      raw.attestation = { enabled: false, verify_base_url: "https://verify.eigencloud.xyz" };
    });
    bootstrap(configPath);
    const app = express();
    app.use(express.json());
    expect(registerAttestationRoutes(app)).toBe(false);
    const srv = await listen(app);
    try {
      const resp = await realFetch(`http://127.0.0.1:${srv.port}/attest/resource`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource: "http://127.0.0.1:3402/api/v1/x402/premium/data" }),
      });
      expect(resp.status).toBe(404);
    } finally {
      await srv.close();
    }
  });

  test("TEE success returns verifyUrl", async () => {
    const configPath = writeConfig("attest-on", (raw) => {
      raw.attestation = {
        enabled: true,
        verify_base_url: "https://verify.eigencloud.xyz",
        attest_api_url: "http://127.0.0.1:9/attest/resource",
      };
    });
    bootstrap(configPath);
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("http://127.0.0.1:9/")) {
        expect(init?.method).toBe("POST");
        const sent = JSON.parse(String(init?.body));
        expect(sent.resource).toContain("/api/v1/x402/premium/data");
        return new Response(
          JSON.stringify({
            signature: "0xabc",
            message: "vet402-attestation/v1|demo",
            verifyUrl: "https://verify.eigencloud.xyz/demo",
            decisionSha256: "0x" + "00".repeat(32),
            dockerImageDigest: "sha256:demo",
            eigenDeployId: "local",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return realFetch(input, init);
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    expect(registerAttestationRoutes(app)).toBe(true);
    const srv = await listen(app);
    try {
      const resp = await realFetch(`http://127.0.0.1:${srv.port}/attest/resource`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource: "http://127.0.0.1:3402/api/v1/x402/premium/data" }),
      });
      expect(resp.status).toBe(200);
      const json = (await resp.json()) as { verifyUrl?: string };
      expect(json.verifyUrl).toBe("https://verify.eigencloud.xyz/demo");
    } finally {
      await srv.close();
    }
  });

  test("TEE refusal returns attestation_refused and an audit row", async () => {
    const configPath = writeConfig("attest-refuse", (raw) => {
      raw.attestation = {
        enabled: true,
        verify_base_url: "https://verify.eigencloud.xyz",
        attest_api_url: "http://127.0.0.1:9/attest/resource",
      };
    });
    bootstrap(configPath);
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("http://127.0.0.1:9/")) {
        return new Response(JSON.stringify({ allowed: false, recommendation: "BLOCK" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    registerAttestationRoutes(app);
    const srv = await listen(app);
    try {
      const resp = await realFetch(`http://127.0.0.1:${srv.port}/attest/resource`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource: "https://market.datapackvibe.com/x402/assistant-ib26-weather-10-187" }),
      });
      expect(resp.status).toBe(403);
      const json = (await resp.json()) as { error?: string; vet402Recommendation?: string };
      expect(json.error).toBe("attestation_refused");
      expect(json.vet402Recommendation).toBe("BLOCK");
      const rows = queryAuditLog({ category: "payment", limit: 20 });
      expect(rows.some((row) => row.action === "attestation_refused")).toBe(true);
      const files = fs.readdirSync(artifactDir).filter((name) => name.startsWith("attest_refuse_"));
      expect(files.length).toBeGreaterThan(0);
    } finally {
      await srv.close();
    }
  });
});
