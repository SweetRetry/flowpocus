import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ApprovalButtons } from "@/components/approval-buttons"
import { PromptPage } from "@/components/prompt-page"
import { authClient, requireUser } from "@/lib/auth"

interface DeviceSearch {
  user_code?: string
}

export const Route = createFileRoute("/device")({
  ssr: false,
  validateSearch: ({ user_code }: Record<string, unknown>): DeviceSearch =>
    typeof user_code === "string" ? { user_code } : {},
  beforeLoad: ({ location }) => requireUser(location.href),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps: { user_code = "" } }) => {
    const { data } = await authClient.device({ query: { user_code } })
    return data?.status === "pending" ? user_code : null
  },
  component: DevicePage,
})

const CLOSED = "This code is no longer valid. Run the command again to get a new link."

function DevicePage() {
  const code = Route.useLoaderData()
  const [outcome, setOutcome] = useState<string>()

  if (!code || outcome) return <PromptPage title={outcome ?? CLOSED} />

  return (
    <PromptPage
      title="Let the Flowpocus CLI act as you?"
      description={
        <>
          Only continue if your terminal shows the code{" "}
          <strong className="font-semibold text-foreground">{code}</strong>. The CLI has to ask you
          before it deletes anything.
        </>
      }
    >
      <ApprovalButtons
        approve="Allow"
        decline="Don't allow"
        onDecide={async (allowed) => {
          const decide = allowed ? authClient.device.approve : authClient.device.deny
          const { error } = await decide({ userCode: code })
          const answer = allowed ? "You're signed in. Go back to your terminal." : "Not allowed."
          setOutcome(error ? CLOSED : answer)
        }}
      />
    </PromptPage>
  )
}
