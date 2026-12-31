import { Elysia } from "elysia"
import { CanvasCommandError } from "../commands"

export const commandErrors = new Elysia({ name: "command-errors" }).onError(
  { as: "scoped" },
  ({ error, status }) => {
    if (!(error instanceof CanvasCommandError)) return
    const { code, message, details } = error
    return status(error.status, { error: { code, message, details } })
  }
)
