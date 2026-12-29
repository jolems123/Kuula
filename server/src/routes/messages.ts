import crypto from "node:crypto";
import { Router, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { authenticateToken, hasPermission } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";

const router = Router();
const CUSTOMER_ROLES = new Set(["user", "customer"]);
const MAX_MESSAGE_LENGTH = 2_000;

// GET /api/messages
router.get("/", authenticateToken, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const isAdmin = hasPermission(req.user!.role, "support.manage");

  // Support staff may narrow to one customer's conversation; listings are capped to the
  // most recent messages instead of returning every message ever sent.
  const customerId = isAdmin && typeof req.query.customerId === "string" ? req.query.customerId : "";
  const where = isAdmin
    ? (customerId ? { OR: [{ senderId: customerId }, { receiverId: customerId }] } : {})
    : { OR: [{ senderId: userId }, { receiverId: userId }] };
  const take = Math.min(1_000, Math.max(1, Number(req.query.limit) || 500));

  const messages = (await prisma.message.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
  })).reverse();

  res.json({
    messages: messages.map((m) => ({
      id: m.id,
      senderId: m.senderId,
      receiverId: m.receiverId,
      content: m.content,
      createdAt: m.createdAt,
      isRead: m.isRead,
    })),
  });
});

// POST /api/messages
router.post("/", authenticateToken, async (req: Request, res: Response) => {
  const content = typeof req.body.content === "string" ? req.body.content.trim() : "";
  const receiverId = typeof req.body.receiverId === "string" ? req.body.receiverId : undefined;
  const userId = req.user!.userId;

  if (!content) throw new AppError("Message content is required", 400);
  if (content.length > MAX_MESSAGE_LENGTH) throw new AppError(`Message content must be ${MAX_MESSAGE_LENGTH} characters or fewer`, 400);

  if (CUSTOMER_ROLES.has(req.user!.role)) {
    // Customer support messages are always routed server-side to an active admin.
    // Never trust a caller-supplied receiverId: that would allow customer-to-customer messaging.
    const admin = await prisma.user.findFirst({
      where: { role: { in: ["support", "administrator", "admin", "super_admin"] }, deletedAt: null },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    if (!admin) throw new AppError("Kuula support is temporarily unavailable", 503);

    const tickets = await prisma.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM support_tickets WHERE customer_id=${userId}::uuid AND status<>'closed' ORDER BY updated_at DESC LIMIT 1`);
    const ticketId = tickets[0]?.id ?? crypto.randomUUID();
    if (!tickets[0]) await prisma.$executeRaw(Prisma.sql`INSERT INTO support_tickets(id,customer_id,assigned_to) VALUES(${ticketId}::uuid,${userId}::uuid,${admin.id}::uuid)`);
    const message = await prisma.message.create({
      data: { senderId: userId, receiverId: admin.id, content },
    });
    await prisma.$executeRaw(Prisma.sql`UPDATE messages SET ticket_id=${ticketId}::uuid WHERE id=${message.id}::uuid`);
    await prisma.$executeRaw(Prisma.sql`UPDATE support_tickets SET updated_at=CURRENT_TIMESTAMP,status=CASE WHEN status='closed' THEN 'open' ELSE status END,closed_at=NULL WHERE id=${ticketId}::uuid`);

    res.json({
      message: {
        id: message.id,
        senderId: message.senderId,
        receiverId: message.receiverId,
        content: message.content,
        createdAt: message.createdAt,
        isRead: message.isRead,
      },
    });
    return;
  }

  if (!hasPermission(req.user!.role, "support.manage")) {
    throw new AppError("Use the assigned credit-case communication channel for staff messages", 403);
  }

  if (!receiverId) throw new AppError("Receiver ID is required", 400);
  const receiver = await prisma.user.findFirst({ where: { id: receiverId, deletedAt: null }, select: { id: true } });
  if (!receiver) throw new AppError("This customer's account has been closed, so they cannot receive replies", 404);

  const tickets = await prisma.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM support_tickets WHERE customer_id=${receiver.id}::uuid AND status<>'closed' ORDER BY updated_at DESC LIMIT 1`);
  if (!tickets[0]) throw new AppError("Open ticket not found for customer", 409);
  const message = await prisma.message.create({
    data: { senderId: userId, receiverId: receiver.id, content },
  });
  await prisma.$executeRaw(Prisma.sql`UPDATE messages SET ticket_id=${tickets[0].id}::uuid WHERE id=${message.id}::uuid`);
  await prisma.$executeRaw(Prisma.sql`UPDATE support_tickets SET updated_at=CURRENT_TIMESTAMP,status='in_progress' WHERE id=${tickets[0].id}::uuid`);

  res.json({
    message: {
      id: message.id,
      senderId: message.senderId,
      receiverId: message.receiverId,
      content: message.content,
      createdAt: message.createdAt,
      isRead: message.isRead,
    },
  });
});

export default router;
