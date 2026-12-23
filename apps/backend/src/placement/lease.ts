import { canvasLeases, type DatabaseClient } from "@workspace/database"
import { and, eq, exists, gt, inArray, lt, or, sql } from "drizzle-orm"
import { createLogger } from "../lib/logger"
import type { CanvasLocation, CanvasPlacement } from "./types"

const logger = createLogger("placement")

interface LeasePlacementOptions {
  db: DatabaseClient
  instanceId: string
  instanceUrl: string
  onLost: (canvasId: string) => void
  ttlMs?: number
}

export function createLeasePlacement({
  db,
  instanceId,
  instanceUrl,
  onLost,
  ttlMs = 30_000,
}: LeasePlacementOptions): CanvasPlacement & { renew(): Promise<void> } {
  const held = new Set<string>()
  const expiresAt = sql`now() + make_interval(secs => ${ttlMs / 1000})`

  async function renew() {
    if (held.size === 0) return
    const ids = [...held]
    const renewed = await db
      .update(canvasLeases)
      .set({ expiresAt })
      .where(and(eq(canvasLeases.ownerId, instanceId), inArray(canvasLeases.canvasId, ids)))
      .returning({ canvasId: canvasLeases.canvasId })
    const kept = new Set(renewed.map((row) => row.canvasId))

    for (const canvasId of ids) {
      if (kept.has(canvasId) || !held.delete(canvasId)) continue
      logger.warn({ canvasId, instanceId }, "Lost canvas lease to another instance")
      onLost(canvasId)
    }
  }

  async function claim(canvasId: string): Promise<boolean> {
    const claimed = await db
      .insert(canvasLeases)
      .values({ canvasId, ownerId: instanceId, ownerUrl: instanceUrl, expiresAt })
      .onConflictDoUpdate({
        target: canvasLeases.canvasId,
        set: { ownerId: instanceId, ownerUrl: instanceUrl, expiresAt },
        setWhere: or(eq(canvasLeases.ownerId, instanceId), lt(canvasLeases.expiresAt, sql`now()`)),
      })
      .returning({ canvasId: canvasLeases.canvasId })
    return claimed.length > 0
  }

  const timer = setInterval(() => {
    renew().catch((error) => logger.error({ error }, "Lease renewal failed"))
  }, ttlMs / 3)
  timer.unref()

  return {
    async route(canvasId): Promise<CanvasLocation> {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await claim(canvasId)) return { kind: "local" }
        const lease = await db.query.canvasLeases.findFirst({
          where: and(eq(canvasLeases.canvasId, canvasId), gt(canvasLeases.expiresAt, sql`now()`)),
        })
        if (lease) return { kind: "remote", url: lease.ownerUrl }
      }
      throw new Error(`Could not route canvas ${canvasId}: its lease kept changing hands`)
    },

    async acquire(canvasId) {
      if (!(await claim(canvasId))) return false
      held.add(canvasId)
      return true
    },

    fence(canvasId) {
      return exists(
        db
          .select({ canvasId: canvasLeases.canvasId })
          .from(canvasLeases)
          .where(and(eq(canvasLeases.canvasId, canvasId), eq(canvasLeases.ownerId, instanceId)))
          .for("share")
      )
    },

    async release(canvasId) {
      held.delete(canvasId)
    },

    async close() {
      clearInterval(timer)
      held.clear()
      await db.delete(canvasLeases).where(eq(canvasLeases.ownerId, instanceId))
    },

    renew,
  }
}
