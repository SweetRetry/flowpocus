import { Elysia } from "elysia"
import { z } from "zod"
import type { Caller } from "../auth"
import {
  CanvasCommandError,
  decideApproval,
  getApproval,
  listPendingApprovals,
  parseInput,
} from "../commands"
import { signedIn } from "./signed-in"

const decisionSchema = z.object({ decision: z.enum(["approved", "declined"]) })

function requirePerson({ kind, userId }: Caller): string {
  if (kind === "person") return userId
  throw new CanvasCommandError(
    "PERSON_REQUIRED",
    403,
    "Only the signed-in user can see and decide approvals, in the browser"
  )
}

export const approvalRoutes = new Elysia({ prefix: "/api/approvals" })
  .use(signedIn)
  .get("", async ({ caller }) => ({ data: await listPendingApprovals(requirePerson(caller)) }))
  .get("/:id", ({ caller, params }) => getApproval(requirePerson(caller), params.id))
  .post("/:id", ({ caller, params, body }) => {
    const { decision } = parseInput(decisionSchema, body, "INVALID_REQUEST", "Invalid decision")
    return decideApproval(requirePerson(caller), params.id, decision)
  })
