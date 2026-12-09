import { Router } from "express";
import prisma from "../lib/prisma.js";
import { partnerTokenMatches } from "../lib/tibapay-partner-auth.js";

const router = Router();

// No borrower records, payment credentials or mutations are exposed here.
// The public business-only product restriction remains intact.
router.get("/readiness", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (process.env.TIBAPAY_PARTNER_ENABLED !== "true") {
    res.status(404).json({ error: "Partner endpoint unavailable" });
    return;
  }
  if (!partnerTokenMatches(req.get("authorization"), process.env.TIBAPAY_PARTNER_TOKEN)) {
    res.status(401).json({ error: "Invalid partner credentials" });
    return;
  }
  try {
    const [product, partner] = await Promise.all([
      prisma.creditProduct.findUnique({ where: { code: "UG_HEALTH_TIBAPAY" }, select: { status: true, category: true, disbursementMode: true } }),
      prisma.partner.findUnique({ where: { code: "TIBAPAY_UG" }, select: { status: true } }),
    ]);
    res.json({
      contractVersion: 1,
      service: "kuula",
      partner: "tibapay",
      authenticated: true,
      databaseReady: true,
      healthcareProductActive: product?.status === "active" && product.category === "health" && product.disbursementMode === "direct_payee",
      healthcarePartnerActive: partner?.status === "active",
      originationEnabled: false,
      settlementEnabled: false,
    });
  } catch {
    res.status(503).json({ error: "Partner readiness unavailable" });
  }
});

export default router;
