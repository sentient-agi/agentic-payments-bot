import type { PayOrRefuseResult, PayResult } from "@vet402/sdk";
import { getConfig } from "../../config/loader";
import { esmImport } from "../vet402/esm-import";
import { getLogger } from "../../logging/logger";
import { auditLog } from "../../db/audit";
import { createLazyPayerAccount } from "./vet402-lazy-signer";
import type { PaymentIntent } from "../router";

export type Vet402X402Context = {
  intent: PaymentIntent;
  walletKeyAlias: string;
  txId: string;
  amountUsd: number;
  /** Result of discoverPaymentRequirements. The payee is details.payTo. */
  payee: string;
};

type PayOrRefuseFn = (input: {
  network?: "base" | "base-sepolia";
  resource: string;
  payee: string;
  amountUsd: number;
  fetch: typeof fetch;
  account: ReturnType<typeof createLazyPayerAccount>;
  apiUrl?: string;
  decisionStore?: string;
  source?: string;
  policy?: { requireVet402Allow?: boolean };
}) => Promise<PayOrRefuseResult>;

type PayFn = (
  url: string,
  init: { method?: string } | undefined,
  options: {
    account: ReturnType<typeof createLazyPayerAccount>;
    allowUnknown?: boolean;
    network?: "base" | "base-sepolia";
    apiUrl?: string;
    decisionStore?: string;
    fetch?: typeof fetch;
  },
) => Promise<PayResult>;

let payOrRefuseOverride: PayOrRefuseFn | null = null;
let payOverride: PayFn | null = null;

export function setPayOrRefuseForTests(fn: PayOrRefuseFn | null): void {
  payOrRefuseOverride = fn;
}

export function setPayForTests(fn: PayFn | null): void {
  payOverride = fn;
}

function assertNotUnmockedJest(what: string): void {
  if (process.env.JEST_WORKER_ID) {
    throw new Error(`${what} override was not set; refusing to call the network from jest`);
  }
}

async function loadPayOrRefuse(): Promise<PayOrRefuseFn> {
  if (payOrRefuseOverride) return payOrRefuseOverride;
  assertNotUnmockedJest("payOrRefuse");
  const mod = await esmImport<typeof import("vet402/buyer")>("vet402/buyer");
  return mod.payOrRefuse as PayOrRefuseFn;
}

async function loadPay(): Promise<PayFn> {
  if (payOverride) return payOverride;
  assertNotUnmockedJest("pay");
  const mod = await esmImport<typeof import("@vet402/sdk")>("@vet402/sdk");
  return mod.pay as PayFn;
}

export function isSelfPaywallUrl(resource: string): boolean {
  try {
    const u = new URL(resource);
    const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
    return local && u.pathname.replace(/\/+$/, "") === "/api/v1/x402/premium/data";
  } catch {
    return false;
  }
}

function chainName(network: string | undefined): "base" | "base-sepolia" {
  if (network === "base" || network === "base-sepolia") return network;
  return "base-sepolia";
}

function walletAddress(walletKeyAlias: string): string {
  const cfg = getConfig();
  const walletCfg = cfg.wallets?.[walletKeyAlias];
  if (!walletCfg?.payer_public_address) {
    throw new Error(`missing wallets.${walletKeyAlias}.payer_public_address in config`);
  }
  return walletCfg.payer_public_address;
}

/** Calls pay() only for a self-hosted paywall with unknown_seller_demo set to pay_fn_allow_unknown. Otherwise returns null. */
export async function runVet402AllowViaPay(
  ctx: Vet402X402Context,
): Promise<PayResult | null> {
  const cfg = getConfig();
  const gate = cfg.protocols.x402.vet402;
  if (!gate?.enabled) return null;
  if (gate.unknown_seller_demo !== "pay_fn_allow_unknown") return null;
  if (!isSelfPaywallUrl(ctx.intent.recipient)) return null;

  const account = createLazyPayerAccount({
    walletKeyAlias: ctx.walletKeyAlias,
    payerPublicAddress: walletAddress(ctx.walletKeyAlias),
  });
  const pay = await loadPay();
  // PayOptions in @vet402/sdk@0.10.6 has decisionStore but no source field.
  const result = await pay(ctx.intent.recipient, { method: "GET" }, {
    account,
    allowUnknown: true,
    network: chainName(gate.network ?? ctx.intent.network ?? "base-sepolia"),
    apiUrl: gate.api_url,
    decisionStore: gate.decision_store,
    fetch,
  });

  const logger = getLogger();
  logger.info("vet402 pay (allowUnknown) finished", {
    status: result.status,
    signed: result.signed,
    txHash: result.txHash,
  });
  auditLog(
    result.status === "paid" || result.status === "no_payment_required" ? "info" : "error",
    "payment",
    "vet402_pay_allow_unknown",
    {
      tx_id: ctx.txId,
      resource: ctx.intent.recipient,
      status: result.status,
      signed: result.signed,
      allowUnknown: true,
      txHash: result.txHash,
    },
  );
  return result;
}

export async function runVet402PayOrRefuse(
  ctx: Vet402X402Context,
): Promise<PayOrRefuseResult | null> {
  const cfg = getConfig();
  const gate = cfg.protocols.x402.vet402;
  if (!gate?.enabled) return null;

  const account = createLazyPayerAccount({
    walletKeyAlias: ctx.walletKeyAlias,
    payerPublicAddress: walletAddress(ctx.walletKeyAlias),
  });

  const payOrRefuse = await loadPayOrRefuse();
  const result = await payOrRefuse({
    network: chainName(gate.network ?? ctx.intent.network ?? "base-sepolia"),
    resource: ctx.intent.recipient,
    payee: ctx.payee,
    amountUsd: ctx.amountUsd,
    fetch,
    account,
    apiUrl: gate.api_url,
    decisionStore: gate.decision_store,
    source: gate.source ?? "agentic-payments-bot",
    policy: { requireVet402Allow: true },
  });

  const logger = getLogger();
  logger.info("vet402 payOrRefuse finished", {
    status: result.status,
    signed: result.signed,
    rail: result.rail,
  });
  auditLog(
    result.status === "refused" ? "info" : result.status === "paid" ? "info" : "error",
    "payment",
    "vet402_pay_or_refuse",
    {
      tx_id: ctx.txId,
      resource: ctx.intent.recipient,
      status: result.status,
      signed: result.signed,
      decision: result.decision,
    },
  );
  return result;
}
