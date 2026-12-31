import { Elysia } from "elysia"
import { type Caller, identify } from "../auth"
import { CanvasCommandError } from "../commands"

async function requireCaller(request: Request): Promise<Caller> {
  const caller = await identify(request)
  if (caller instanceof Response) {
    throw new CanvasCommandError("SIGN_IN_REQUIRED", 401, "Sign in first")
  }
  return caller
}

export const signedIn = new Elysia({ name: "signed-in" })
  .onError({ as: "scoped" }, ({ error, status }) => {
    if (!(error instanceof CanvasCommandError)) return
    const { code, message, details } = error
    return status(error.status, { error: { code, message, details } })
  })
  .resolve({ as: "scoped" }, async ({ request }) => ({ caller: await requireCaller(request) }))
