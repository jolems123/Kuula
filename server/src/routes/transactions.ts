import { Router, Request, Response } from "express";
import prisma from "../lib/prisma.js";
import { authenticateToken, hasPermission } from "../middleware/auth.js";

const router = Router();
const ACTIVE_TRANSACTION_TYPES = ["loan_disbursement", "loan_disbursement_leg", "loan_payment", "customer_refund"];

// GET /api/transactions
router.get("/", authenticateToken, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const isAdmin = hasPermission(req.user!.role, "reconciliation.manage");

  const where = {
    ...(isAdmin ? {} : { userId }),
    type: { in: ACTIVE_TRANSACTION_TYPES },
  };

  const transactions = await prisma.transaction.findMany({
    where,
    select: {
      id: true,
      userId: true,
      loanId: true,
      type: true,
      amount: true,
      customerFee: true,
      providerFee: true,
      status: true,
      reference: true,
      provider: true,
      providerStatus: true,
      reconciliationStatus: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  res.json({
    transactions: transactions.map((transaction) => ({
      id: transaction.id,
      ...(isAdmin ? { userId: transaction.userId } : {}),
      loanId: transaction.loanId,
      type: transaction.type,
      amount: Number(transaction.amount),
      customerFee: Number(transaction.customerFee),
      providerFee: transaction.providerFee === null ? null : Number(transaction.providerFee),
      status: transaction.status,
      reference: transaction.reference,
      provider: transaction.provider,
      providerStatus: transaction.providerStatus,
      reconciliationStatus: transaction.reconciliationStatus,
      createdAt: transaction.createdAt,
      updatedAt: transaction.updatedAt,
    })),
  });
});

export default router;
