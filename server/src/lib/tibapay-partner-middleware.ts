import { Request, Response, NextFunction } from "express";
import prisma from "./prisma.js";
import { partnerTokenMatches } from "./tibapay-partner-auth.js";
import { verifySignature } from "./tibapay-signing.js";

/** Intake bearer token: identifies the TibaPay server. */
export function partner(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.TIBAPAY_INTAKE_TOKEN;
  if (!secret || secret === process.env.TIBAPAY_PARTNER_TOKEN || !partnerTokenMatches(req.get("authorization"), secret)) {
    res.status(401).json({ error: "Invalid partner credentials" });
    return;
  }
  next();
}

/** Signed, single-use requests: a captured call cannot be replayed or altered. */
export async function signed(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.TIBAPAY_REQUEST_SIGNING_SECRET;
  if (secret && (secret === process.env.TIBAPAY_INTAKE_TOKEN || secret === process.env.TIBAPAY_PARTNER_TOKEN || secret === process.env.TIBAPAY_EVENTS_SIGNING_SECRET)) {
    res.status(503).json({ error: "Healthcare financing is not activated" });
    return;
  }
  const check = verifySignature(secret, {
    timestamp: req.get("x-tibapay-timestamp"),
    nonce: req.get("x-tibapay-nonce"),
    signature: req.get("x-tibapay-signature"),
    method: req.method,
    path: req.originalUrl.split("?")[0],
    body: (req as Request & { rawBody?: Buffer }).rawBody,
  });
  if (!check.ok) {
    res.status(check.reason === "not_configured" ? 503 : 401).json({ error: check.reason === "not_configured" ? "Healthcare financing is not activated" : "Invalid request signature" });
    return;
  }
  try {
    await prisma.tibaPayRequestNonce.create({ data: { nonce: check.nonce } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") { res.status(409).json({ error: "Replayed request rejected" }); return; }
    throw error;
  }
  next();
}
