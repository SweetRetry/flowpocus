import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ApprovalButtons } from "@/components/approval-buttons"
import { PromptPage } from "@/components/prompt-page"
import { type Approval, decideApproval, getApproval } from "@/lib/approvals"
import { requireUser } from "@/lib/auth"

export const Route = createFileRoute("/approve/$approvalId")({
  ssr: false,
  beforeLoad: ({ location }) => requireUser(location.href),
  loader: ({ params }) => getApproval(params.approvalId),
  component: ApprovePage,
})

const OUTCOMES: Record<Exclude<Approval["status"], "pending">, string> = {
  approved: "Approved. Go back to your agent.",
  declined: "Declined. Nothing was deleted.",
  used: "Done. This approval has been used.",
}

function ApprovePage() {
  const requested = Route.useLoaderData()
  const [decided, setDecided] = useState<Approval | null>()
  const approval = decided === undefined ? requested : decided

  if (!approval) {
    return (
      <PromptPage
        title="There is nothing to approve here"
        description="The request has expired, or it was sent to another account."
      />
    )
  }
  if (approval.status !== "pending") return <PromptPage title={OUTCOMES[approval.status]} />

  return (
    <PromptPage title={approval.question} description={`${approval.agentName} is asking.`}>
      <ApprovalButtons
        destructive
        approve="Delete"
        decline="Keep it"
        onDecide={async (approved) =>
          setDecided(await decideApproval(approval.id, approved ? "approved" : "declined"))
        }
      />
    </PromptPage>
  )
}
