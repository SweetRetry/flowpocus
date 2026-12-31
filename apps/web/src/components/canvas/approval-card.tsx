import { ApprovalButtons } from "@/components/approval-buttons"
import type { Approval, Decision } from "@/lib/approvals"

interface ApprovalCardProps {
  approval: Approval
  onDecide: (id: string, decision: Decision) => Promise<void>
}

export function ApprovalCard({ approval, onDecide }: ApprovalCardProps) {
  return (
    <section
      aria-live="polite"
      aria-label={`${approval.agentName} needs your approval`}
      className="w-80 rounded-xl border bg-card p-4 text-card-foreground shadow-lg"
    >
      <p className="text-xs text-muted-foreground">{approval.agentName} is asking</p>
      <p className="mt-1 mb-4 text-pretty text-sm font-medium leading-relaxed">
        {approval.question}
      </p>
      <ApprovalButtons
        destructive
        approve="Delete"
        decline="Keep it"
        onDecide={(approved) => onDecide(approval.id, approved ? "approved" : "declined")}
      />
    </section>
  )
}
