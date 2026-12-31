import { z } from "zod"

export class CanvasCommandError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 500 | 503,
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
