// Modified in this fork to add the vet402 pre-payment check (see README).
// Configuration Loader & Types
//
import * as fs from "fs";
import * as path from "path";
import YAML from "yaml";
import { z } from "zod";

// ─── Zod Schemas ────────────────────────────────────────────────────────────

const TimeRestrictionSchema = z.object({
  enabled: z.boolean(),
  allowed_hours: z.object({ start: z.number(), end: z.number() }),
  allowed_days: z.array(z.number()),
});

const Vet402GateSchema = z
  .object({
    enabled: z.boolean().default(false),
    api_url: z.string().url().default("https://vet402.com/api/v1"),
    decision_store: z.string().optional(),
    on_refuse: z.enum(["fail_transaction", "audit_only"]).default("fail_transaction"),
    network: z.string().optional(),
    source: z.string().default("agentic-payments-bot"),
    /**
     * Demo path for sellers with no vet402 record. Use pay_fn_allow_unknown. When unset, the bot refuses URLs with no record (SDK default).
     */
    unknown_seller_demo: z
      .enum(["unset", "pay_fn_allow_unknown", "pay_or_refuse_caller_policy"])
      .default("unset"),
  })
  .default({ enabled: false });

/** Optional. Enable only to expose an EigenCompute attestation URL. */
const AttestationGateSchema = z
  .object({
    enabled: z.boolean().default(false),
    verify_base_url: z.string().url().default("https://verify.eigencloud.xyz"),
    /** Public endpoint of the TEE app (set after deploy). When unset, the attestation route is not registered. */
    attest_api_url: z.string().url().optional(),
  })
  .default({ enabled: false });

const PolicyRulesSchema = z.object({
  single_transaction: z.object({ max_amount_usd: z.number() }),
  daily: z.object({
    max_total_usd: z.number(),
    max_transaction_count: z.number(),
  }),
  weekly: z.object({
    max_total_usd: z.number(),
    max_transaction_count: z.number(),
  }),
  monthly: z.object({
    max_total_usd: z.number(),
    max_transaction_count: z.number(),
  }),
  time_restrictions: TimeRestrictionSchema,
  whitelist: z.object({
    enabled: z.boolean(),
    addresses: z.array(z.string()),
  }),
  blacklist: z.object({
    enabled: z.boolean(),
    addresses: z.array(z.string()),
  }),
  allowed_currencies: z.array(z.string()),
});

const ConfigSchema = z.object({
  skill: z.object({ name: z.string(), version: z.string() }),
  dry_run: z.object({
    enabled: z.boolean().default(false),
    encryption_key_env: z.string().default("DRYRUN_ENCRYPTION_KEY"),
    stub_mode: z.enum(["success", "failure", "random"]).default("success"),
    simulated_latency_ms: z.number().default(500),
  }).default({ enabled: false, encryption_key_env: "DRYRUN_ENCRYPTION_KEY", stub_mode: "success", simulated_latency_ms: 500 }),
  database: z.object({
    path: z.string(),
    wal_mode: z.boolean().default(true),
    busy_timeout_ms: z.number().default(5000),
  }),
  protocols: z.object({
    x402: z.object({
      enabled: z.boolean(),
      facilitator_url: z.string(),
      default_network: z.string(),
      default_asset: z.string(),
      timeout_ms: z.number(),
      // Server-side (paywall) configuration
      server: z.object({
        enabled: z.boolean().default(false),
        pay_to_address: z.string().default("0x0000000000000000000000000000000000000001"),
        default_price: z.string().default("1000000"),
        default_description: z.string().default("Access to premium agentic data feed"),
      }).default({ enabled: false, pay_to_address: "0x0000000000000000000000000000000000000001", default_price: "1000000", default_description: "Access to premium agentic data feed" }),
      vet402: Vet402GateSchema.optional(),
    }).passthrough(),
    ap2: z.object({
      enabled: z.boolean(),
      mandate_issuer: z.string(),
      credential_provider_url: z.string(),
      timeout_ms: z.number(),
      // Server-side (mandate processor) configuration
      server: z.object({
        enabled: z.boolean().default(false),
        agent_id: z.string().default("openclaw-payments-agent"),
      }).default({ enabled: false, agent_id: "openclaw-payments-agent" }),
      vet402: Vet402GateSchema.optional(),
    }).passthrough(),
    mpp: z.object({
      enabled: z.boolean().default(true),
      merchant_id: z.string().default("agentic-payments-bot"),
      accepted_rails: z
        .array(z.enum(["x402", "stripe", "paypal", "card", "crypto"]))
        .default(["x402", "stripe"]),
      default_network: z.string().default("base"),
      default_asset: z.string().default("USDC"),
      pay_to: z.string().optional(),
      signing_secret: z.string().optional(),
      timeout_ms: z.number().int().positive().default(15000),
      vet402: Vet402GateSchema.optional(),
    }).default({}),
  }),
  web3: z.record(
    z.string(),
    z.object({
      enabled: z.boolean(),
      rpc_url: z.string(),
      chain_id: z.number(),
    })
  ),
  web2: z.object({
    stripe: z.object({ enabled: z.boolean(), api_version: z.string() }),
    paypal: z.object({
      enabled: z.boolean(),
      environment: z.string(),
      base_url: z.string(),
    }),
    visa: z.object({ enabled: z.boolean(), base_url: z.string() }),
    mastercard: z.object({ enabled: z.boolean(), base_url: z.string() }),
    googlepay: z.object({
      enabled: z.boolean(),
      environment: z.enum(["TEST", "PRODUCTION"]).default("TEST"),
      base_url: z.string(),
      allowed_card_networks: z.array(z.string()).default(["AMEX", "DISCOVER", "JCB", "MASTERCARD", "VISA"]),
      allowed_auth_methods: z.array(z.string()).default(["PAN_ONLY", "CRYPTOGRAM_3DS"]),
    }),
    applepay: z.object({
      enabled: z.boolean(),
      base_url: z.string(),
      domain: z.string(),
      display_name: z.string().default("OpenClaw Payments"),
      supported_networks: z.array(z.string()).default(["visa", "masterCard", "amex", "discover"]),
      merchant_capabilities: z.array(z.string()).default(["supports3DS", "supportsCredit", "supportsDebit"]),
    }),
  }),
  kms: z.object({
    enabled: z.boolean(),
    provider: z
      .enum(["aws-kms", "os-keyring", "dbus-secret", "gpg", "local-aes"])
      .default("aws-kms"),
    region: z.string().optional().default("us-east-1"),
    key_id_env: z.string().optional().default("AWS_KMS_KEY_ID"),
    // Linux-specific: which library to use for os-keyring provider
    linux_keyring_backend: z
      .enum(["keytar", "dbus-next"])
      .optional()
      .default("keytar"),
    // GnuPG provider settings
    gpg_key_id: z.string().optional(),   // GPG key fingerprint or email
    gpg_binary: z.string().optional().default("gpg2"),  // path to gpg binary
  }),
  policy: z.object({
    enabled: z.boolean(),
    rules: PolicyRulesSchema,
    require_human_confirmation_on_violation: z.boolean(),
  }),
  logging: z.object({
    level: z.enum(["debug", "info", "warn", "error"]),
    stdout: z.boolean(),
    stderr_errors: z.boolean(),
    file: z.object({
      enabled: z.boolean(),
      path: z.string(),
      max_size_mb: z.number(),
      max_files: z.number(),
    }),
    audit: z.object({ sqlite: z.boolean(), verbose: z.boolean() }),
  }),
  web_api: z.object({
    enabled: z.boolean(),
    host: z.string(),
    port: z.number(),
    cors_origins: z.array(z.string()),
  }),
  cli: z.object({
    interactive_confirmation: z.boolean(),
    colored_output: z.boolean(),
  }),
  wallets: z
    .record(
      z.object({
        payer_public_address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
      })
    )
    .optional(),
  attestation: AttestationGateSchema.optional(),
});

export type AppConfig = z.infer<typeof ConfigSchema>;
export type PolicyRules = z.infer<typeof PolicyRulesSchema>;

// ─── Loader ─────────────────────────────────────────────────────────────────

let _config: AppConfig | null = null;

export function loadConfig(
  configPath?: string
): AppConfig {
  const resolved = configPath ?? path.resolve(process.cwd(), "config", "default.yaml");
  const raw = fs.readFileSync(resolved, "utf-8");
  const parsed = YAML.parse(raw);
  _config = ConfigSchema.parse(parsed);
  return _config;
}

export function getConfig(): AppConfig {
  if (!_config) {
    throw new Error("Config not loaded. Call loadConfig() first.");
  }
  return _config;
}
