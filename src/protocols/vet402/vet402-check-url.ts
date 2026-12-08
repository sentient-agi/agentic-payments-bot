import type { CheckResult } from "vet402";
import { getConfig } from "../../config/loader";
import { esmImport } from "./esm-import";
import { auditLog } from "../../db/audit";

type CheckFn = (url: string, opts?: { apiUrl?: string; fetch?: typeof fetch }) => Promise<CheckResult>;

let checkOverride: CheckFn | null = null;

/**
 * Jest runs CommonJS and `vet402` is ESM-only, so tests replace the dynamic import.
 * Under JEST_WORKER_ID with no replacement set, no real network call is made.
 */
export function setVet402CheckForTests(fn: CheckFn | null): void {
  checkOverride = fn;
}

async function loadCheck(): Promise<CheckFn> {
  if (checkOverride) return checkOverride;
  if (process.env.JEST_WORKER_ID) {
    throw new Error("vet402 check override was not set; refusing to call the network from jest");
  }
  const mod = await esmImport<typeof import("vet402")>("vet402");
  return mod.check;
}

export async function runVet402CheckUrl(
  url: string,
  txId: string,
): Promise<{ allowed: boolean; recommendation?: string }> {
  const cfg = getConfig();
  const ap2Gate = cfg.protocols.ap2.vet402;
  const mppGate = cfg.protocols.mpp?.vet402;
  const gate = ap2Gate?.enabled ? ap2Gate : mppGate?.enabled ? mppGate : undefined;
  if (!gate?.enabled) return { allowed: true };

  const check = await loadCheck();
  // In vet402@0.1.8 the signature is check(url, opts), not check({ url, apiUrl, fetch }).
  const res = await check(url, {
    apiUrl: gate.api_url ?? "https://vet402.com/api/v1",
    fetch,
  });
  const degraded = "degraded" in res && res.degraded === true;
  const allowed = res.recommendation === "ALLOW" && !degraded;
  auditLog("info", "payment", "vet402_check_url", {
    tx_id: txId,
    url,
    recommendation: res.recommendation,
    allowed,
  });
  return { allowed, recommendation: res.recommendation };
}
