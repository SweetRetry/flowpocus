import { canvasCommandRequestSchema, listCanvasCommandDefinitions } from "@workspace/commands"
import { Elysia } from "elysia"
import { CanvasCommandError, executeCanvasCommand, parseInput } from "../commands"
import { signedIn } from "./signed-in"

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw new CanvasCommandError("INVALID_JSON", 400, "Request body must be valid JSON")
  }
}

export const commandRoutes = new Elysia({ prefix: "/api/commands" })
  .use(signedIn)
  .get("", () => ({ data: listCanvasCommandDefinitions() }))
  .post(
    "/:canvasId",
    async ({ caller, params, request }) =>
      executeCanvasCommand(
        caller,
        params.canvasId,
        parseInput(
          canvasCommandRequestSchema,
          await readJson(request),
          "INVALID_REQUEST",
          "Invalid command request"
        )
      ),
    { parse: "none" }
  )
