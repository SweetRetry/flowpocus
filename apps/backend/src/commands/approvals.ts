import { createHash } from "node:crypto"
import { APPROVAL_PENDING, APPROVAL_REQUIRED, createCanvasId } from "@workspace/commands"
import { and, desc, eq, gt } from "drizzle-orm"
import { type Agent, type Caller, WEB_URL } from "../auth"
import { approvals, db, oauthClient } from "../database"
import { CanvasCommandError } from "./errors"

const LIFETIME_MS = 15 * 60 * 1000

export interface Loss {
  question: string
  affected: unknown
}

export type AllowLoss = (loss: Loss) => void

type Approval = typeof approvals.$inferSelect

class ApprovalNeeded extends Error {
  constructor(
    readonly question: string,
    readonly fingerprint: string
  ) {
    super(question)
  }
}

const isOpen = () => gt(approvals.expiresAt, new Date())

function undecided(code: string, { id, question }: Pick<Approval, "id" | "question">) {
  return new CanvasCommandError(code, 409, question, {
    approval: id,
    url: `${WEB_URL}/approve/${id}`,
    next: "Nothing was changed. Ask the user to open this URL and decide. Then send the same request again with this approval.",
  })
}

async function claim(id: string, { userId, clientId }: Agent, canvasId: string) {
  const own = and(
    eq(approvals.id, id),
    eq(approvals.userId, userId),
    eq(approvals.clientId, clientId),
    eq(approvals.canvasId, canvasId),
    isOpen()
  )
  const claimed = await db
    .update(approvals)
    .set({ status: "used" })
    .where(and(own, eq(approvals.status, "approved")))
    .returning()
  if (claimed.length > 0) return claimed[0]

  const existing = await db.query.approvals.findFirst({ where: own })
  if (existing?.status === "pending") throw undecided(APPROVAL_PENDING, existing)
  if (existing?.status === "declined") {
    throw new CanvasCommandError(
      "APPROVAL_DECLINED",
      409,
      "The user declined, so nothing was changed. Do not ask again unless they bring it up."
    )
  }
  return undefined
}

async function ask({ userId, clientId }: Agent, canvasId: string, needed: ApprovalNeeded) {
  const { question, fingerprint } = needed
  const pending = await db.query.approvals.findFirst({
    where: and(
      eq(approvals.userId, userId),
      eq(approvals.clientId, clientId),
      eq(approvals.canvasId, canvasId),
      eq(approvals.fingerprint, fingerprint),
      eq(approvals.status, "pending"),
      isOpen()
    ),
  })
  if (pending) return pending

  const client = await db.query.oauthClient.findFirst({
    where: eq(oauthClient.clientId, clientId),
    columns: { name: true },
  })
  const [created] = await db
    .insert(approvals)
    .values({
      id: createCanvasId(),
      userId,
      clientId,
      agentName: client?.name ?? "An agent",
      canvasId,
      question,
      fingerprint,
      expiresAt: new Date(Date.now() + LIFETIME_MS),
    })
    .returning()
  return created
}

export async function withApproval<T>(
  caller: Caller,
  canvasId: string,
  approvalId: string | undefined,
  run: (allowLoss: AllowLoss) => Promise<T>
): Promise<T> {
  if (caller.kind === "person") return run(() => undefined)

  const approval = approvalId ? await claim(approvalId, caller, canvasId) : undefined
  try {
    return await run(({ question, affected }) => {
      const fingerprint = createHash("sha256")
        .update(JSON.stringify({ canvasId, affected }))
        .digest("hex")
      if (fingerprint !== approval?.fingerprint) throw new ApprovalNeeded(question, fingerprint)
    })
  } catch (error) {
    if (error instanceof ApprovalNeeded) {
      throw undecided(APPROVAL_REQUIRED, await ask(caller, canvasId, error))
    }
    if (approval) {
      await db.update(approvals).set({ status: "approved" }).where(eq(approvals.id, approval.id))
    }
    throw error
  }
}

const shownColumns = {
  id: true,
  agentName: true,
  canvasId: true,
  question: true,
  status: true,
} as const

export function listPendingApprovals(userId: string) {
  return db.query.approvals.findMany({
    columns: shownColumns,
    where: and(eq(approvals.userId, userId), eq(approvals.status, "pending"), isOpen()),
    orderBy: desc(approvals.createdAt),
  })
}

export async function getApproval(userId: string, id: string) {
  const approval = await db.query.approvals.findFirst({
    columns: shownColumns,
    where: and(eq(approvals.id, id), eq(approvals.userId, userId), isOpen()),
  })
  if (!approval) throw new CanvasCommandError("APPROVAL_NOT_FOUND", 404, "Approval not found")
  return approval
}

export async function decideApproval(userId: string, id: string, status: "approved" | "declined") {
  const decided = await db
    .update(approvals)
    .set({ status })
    .where(
      and(
        eq(approvals.id, id),
        eq(approvals.userId, userId),
        eq(approvals.status, "pending"),
        isOpen()
      )
    )
    .returning({ id: approvals.id })
  if (decided.length === 0) {
    throw new CanvasCommandError("APPROVAL_CLOSED", 409, "This request was already decided")
  }
  return getApproval(userId, id)
}

export async function waitForDecision(userId: string, id: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { status } = await getApproval(userId, id)
    if (status !== "pending") return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}
