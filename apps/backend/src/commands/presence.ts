import { createHash } from "node:crypto"
import type { Document } from "@hocuspocus/server"
import type { CanvasAgent } from "@workspace/commands"
import * as encoding from "lib0/encoding"
import { applyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness"
import { z } from "zod"

const TRAVEL_MS = 700
const CLICK_MS = 250
const LINGER_MS = 4000
const ENTRY_OFFSET = { x: -160, y: -120 }
const DEFAULT_COLOR = "#8b5cf6"
const FAMILY_COLORS: [RegExp, string][] = [
  [/claude/i, "#d97706"],
  [/deepseek/i, "#4d6bfe"],
  [/gpt|openai/i, "#10a37f"],
  [/gemini/i, "#1a73e8"],
]

const pointSchema = z.object({ x: z.number(), y: z.number() })
type Point = z.infer<typeof pointSchema>

const lingerTimers = new Map<string, NodeJS.Timeout>()
let lastClock = 0

function nextClockEvenAfterRestart() {
  lastClock = Math.max(lastClock + 1, Date.now())
  return lastClock
}

function awarenessClientId(canvasId: string, name: string): number {
  const digest = createHash("sha256").update(`${canvasId}\0${name}`).digest()
  return digest.readUInt32BE(0) || 1
}

function publish(document: Document, clientId: number, state: object | null) {
  const update = encoding.createEncoder()
  encoding.writeVarUint(update, 1)
  encoding.writeVarUint(update, clientId)
  encoding.writeVarUint(update, nextClockEvenAfterRestart())
  encoding.writeVarString(update, JSON.stringify(state))
  applyAwarenessUpdate(document.awareness, encoding.toUint8Array(update), "agent-presence")
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export interface AgentPresence {
  approach(position: Point, activity: string): Promise<void>
  settle(selection: string[]): void
}

export function openAgentPresence(
  document: Document,
  canvasId: string,
  agent: CanvasAgent
): AgentPresence | null {
  if (document.getConnections().length === 0) {
    return null
  }

  const clientId = awarenessClientId(canvasId, agent.name)
  const timerKey = `${canvasId}:${clientId}`
  const identity = `${agent.model ?? ""} ${agent.name}`
  const user = {
    id: `agent:${agent.name}`,
    name: agent.name,
    color:
      agent.color ?? FAMILY_COLORS.find(([family]) => family.test(identity))?.[1] ?? DEFAULT_COLOR,
    kind: "agent",
    model: agent.model,
    avatarUrl: agent.avatarUrl,
  }
  const show = (cursor: Point, activity: string | null, selection: string[] = []) => {
    clearTimeout(lingerTimers.get(timerKey))
    publish(document, clientId, { user, cursor, selection, activity })
  }

  return {
    async approach(position, activity) {
      if (!document.awareness.getStates().has(clientId)) {
        show({ x: position.x + ENTRY_OFFSET.x, y: position.y + ENTRY_OFFSET.y }, null)
        await sleep(60)
      }
      show(position, activity)
      await sleep(TRAVEL_MS + CLICK_MS)
    },

    settle(selection) {
      const state = document.awareness.getStates().get(clientId)
      const cursor = pointSchema.safeParse(state?.cursor).data
      if (cursor) show(cursor, null, selection)
      lingerTimers.set(
        timerKey,
        setTimeout(() => {
          lingerTimers.delete(timerKey)
          removeAwarenessStates(document.awareness, [clientId], "agent-presence")
        }, LINGER_MS).unref()
      )
    },
  }
}
