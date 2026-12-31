import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  type InputRequiredResult,
  inputRequired,
  inputResponse,
  type ServerContext,
} from "@modelcontextprotocol/server"
import { APPROVAL_PENDING, APPROVAL_REQUIRED, approvalDetailsSchema } from "@workspace/commands"
import { z } from "zod"
import type { Agent } from "../auth"
import { CanvasCommandError, waitForDecision } from "../commands"

const DECISION_WAIT_MS = 50_000

const opensUrlsSchema = z.object({
  [CLIENT_CAPABILITIES_META_KEY]: z.object({
    elicitation: z.object({ url: z.looseObject({}) }),
  }),
})

export function fail(error: unknown): CallToolResult {
  if (!(error instanceof CanvasCommandError)) throw error
  const { code, message, details } = error
  return {
    content: [{ type: "text", text: JSON.stringify({ error: { code, message, details } }) }],
    isError: true,
  }
}

export async function askInBrowser(
  { mcpReq }: ServerContext,
  { userId }: Agent,
  approvalFromModel: string | undefined,
  execute: (approval: string | undefined) => Promise<CallToolResult>
): Promise<CallToolResult | InputRequiredResult> {
  const answer = inputResponse(mcpReq.inputResponses, "approve")
  const asked = answer.kind === "elicit" ? mcpReq.requestState<string>() : undefined
  if (answer.kind === "elicit" && answer.action !== "accept") {
    return fail(
      new CanvasCommandError(
        "APPROVAL_DECLINED",
        409,
        "The user did not open the approval page, so nothing was changed. Do not ask again unless they bring it up."
      )
    )
  }

  if (asked) await waitForDecision(userId, asked, DECISION_WAIT_MS).catch(() => undefined)
  try {
    return await execute(asked ?? approvalFromModel)
  } catch (error) {
    const isUndecided =
      error instanceof CanvasCommandError &&
      [APPROVAL_REQUIRED, APPROVAL_PENDING].includes(error.code)
    if (!isUndecided || !opensUrlsSchema.safeParse(mcpReq.envelope).success) return fail(error)

    const { approval, url } = approvalDetailsSchema.parse(error.details)
    if (approval === asked) return fail(error)
    return inputRequired({
      inputRequests: { approve: inputRequired.elicitUrl({ message: error.message, url }) },
      requestState: approval,
    })
  }
}
