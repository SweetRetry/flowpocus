import { Button } from "@workspace/ui/components/button"
import { useTransition } from "react"

interface ApprovalButtonsProps {
  approve: string
  decline: string
  destructive?: boolean
  onDecide: (approved: boolean) => Promise<unknown>
}

export function ApprovalButtons({
  approve,
  decline,
  destructive = false,
  onDecide,
}: ApprovalButtonsProps) {
  const [isDeciding, startDeciding] = useTransition()
  const decide = (approved: boolean) =>
    startDeciding(async () => {
      await onDecide(approved)
    })

  return (
    <div className="flex gap-2">
      <Button
        size="lg"
        variant={destructive ? "destructive" : "default"}
        disabled={isDeciding}
        onClick={() => decide(true)}
      >
        {approve}
      </Button>
      <Button size="lg" variant="outline" disabled={isDeciding} onClick={() => decide(false)}>
        {decline}
      </Button>
    </div>
  )
}
