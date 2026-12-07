import fs from "fs";
import path from "path";
import type { Express, Request, Response } from "express";
import { getConfig } from "../config/loader";
import { auditLog } from "../db/audit";

const TEE_TIMEOUT_MS = 30_000;

function normalizeResource(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  const localHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (parsed.protocol !== "https:" && !localHttp) return null;
  return parsed.toString();
}

function writeRefuseArtifact(body: unknown): void {
  const dir = path.resolve(process.cwd(), "artifacts");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `attest_refuse_${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(body, null, 2));
}

/**
 * POST /attest/resource. Registered only when attestation.enabled is true and attest_api_url is set.
 * Returns whether the route was registered (tests check for 404 otherwise).
 */
export function registerAttestationRoutes(app: Express): boolean {
  const att = getConfig().attestation;
  if (!att?.enabled || !att.attest_api_url) return false;
  const attestApiUrl = att.attest_api_url;

  app.post("/attest/resource", async (req: Request, res: Response) => {
    const resource = normalizeResource(req.body?.resource);
    if (!resource) {
      auditLog("info", "payment", "attestation_invalid_resource", {
        resource: req.body?.resource ?? null,
      });
      res.status(400).json({ error: "invalid_resource" });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TEE_TIMEOUT_MS);
    try {
      const resp = await fetch(attestApiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resource }),
        signal: controller.signal,
      });
      const text = await resp.text();
      let body: Record<string, unknown> | null = null;
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      } catch {
        body = { raw: text };
      }
      const allowedFalse = body?.allowed === false;
      if (!resp.ok || allowedFalse) {
        const verifyUrl = typeof body?.verifyUrl === "string" ? body.verifyUrl : undefined;
        const recommendation =
          (typeof body?.vet402Recommendation === "string" && body.vet402Recommendation) ||
          (typeof body?.recommendation === "string" && body.recommendation) ||
          "BLOCK";
        if (!verifyUrl) writeRefuseArtifact(body ?? { raw: text });
        auditLog("info", "payment", "attestation_refused", {
          resource,
          vet402Recommendation: recommendation,
          verifyUrl: verifyUrl ?? null,
          tee_status: resp.status,
        });
        const status = allowedFalse || resp.status === 403 ? 403 : 502;
        res.status(status).json({
          error: "attestation_refused",
          vet402Recommendation: recommendation,
          ...(verifyUrl ? { verifyUrl } : {}),
        });
        return;
      }
      res.status(200).json(body ?? {});
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeRefuseArtifact({ error: message, resource });
      auditLog("error", "payment", "attestation_refused", { resource, error: message });
      res.status(502).json({ error: "attestation_refused", vet402Recommendation: "BLOCK" });
    } finally {
      clearTimeout(timer);
    }
  });

  return true;
}
