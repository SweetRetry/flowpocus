import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  type InputRequiredResult,
  inputRequired,
  inputResponse,
  type ServerContext,
} from "@modelcontextprotocol/server"
import { CONFIRMATION_REQUIRED, confirmationDetailsSchema } from "@workspace/commands"
import { z } from "zod"
import { CanvasCommandError } from "../commands"

const answerSchema = z.object({ confirm: z.boolean().meta({ title: "Yes, delete it" }) })

const formCapabilitySchema = z.object({
  [CLIENT_CAPABILITIES_META_KEY]: z.object({
    elicitation: z.union([z.object({ form: z.looseObject({}) }), z.strictObject({})]),
  }),
})

function canAskUser({ mcpReq }: ServerContext): boolean {
  return formCapabilitySchema.safeParse(mcpReq.envelope).success
}

export function fail(error: unknown): CallToolResult {
  if (!(error instanceof CanvasCommandError)) throw error
  const { code, message, details } = error
  return {
    content: [{ type: "text", text: JSON.stringify({ error: { code, message, details } }) }],
    isError: true,
  }
}

export async function confirmWithUser(
  context: ServerContext,
  confirmationFromModel: string | undefined,
  execute: (confirmation: string | undefined) => Promise<CallToolResult>
): Promise<CallToolResult | InputRequiredResult> {
  if (!canAskUser(context)) return execute(confirmationFromModel).catch(fail)

  const { inputResponses, requestState } = context.mcpReq
  const answer = inputResponse(inputResponses, "confirm")
  const isAnswered = answer.kind === "elicit"
  const isAccepted =
    isAnswered &&
    answer.action === "accept" &&
    answerSchema.safeParse(answer.content).data?.confirm === true
  if (isAnswered && !isAccepted) {
    return fail(
      new CanvasCommandError(
        "NOT_CONFIRMED",
        409,
        "The user did not confirm, so nothing was deleted. Do not retry unless they ask for it."
      )
    )
  }

  try {
    return await execute(isAccepted ? requestState<string>() : undefined)
  } catch (error) {
    if (!(error instanceof CanvasCommandError) || error.code !== CONFIRMATION_REQUIRED) {
      return fail(error)
    }
    return inputRequired({
      inputRequests: {
        confirm: inputRequired.elicit({ message: error.message, requestedSchema: answerSchema }),
      },
      requestState: confirmationDetailsSchema.parse(error.details).confirmation,
    })
  }
}
