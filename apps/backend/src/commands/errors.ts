import { createHash } from "node:crypto"
import { CONFIRMATION_REQUIRED } from "@workspace/commands"
import { z } from "zod"

export class CanvasCommandError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 404 | 409 | 500 | 503,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = "CanvasCommandError"
  }
}

export function parseInput<T>(
  schema: z.ZodType<T>,
  value: unknown,
  code: string,
  message: string
): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new CanvasCommandError(code, 400, message, z.flattenError(parsed.error))
  }
  return parsed.data
}

export function requireConfirmation(
  given: string | undefined,
  question: string,
  affected: unknown
): void {
  const confirmation = createHash("sha256")
    .update(JSON.stringify(affected))
    .digest("hex")
    .slice(0, 16)
  if (given === confirmation) return

  throw new CanvasCommandError(CONFIRMATION_REQUIRED, 409, question, {
    confirmation,
    next: "Nothing was changed. Show this question to the user. Only if they agree, send the same request again with this confirmation.",
  })
}
