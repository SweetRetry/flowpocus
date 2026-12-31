import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ApprovalButtons } from "@/components/approval-buttons"
import { PromptPage } from "@/components/prompt-page"
import { authClient } from "@/lib/auth"

export const Route = createFileRoute("/consent")({
  ssr: false,
  loader: async () => {
    const query = new URLSearchParams(window.location.search)
    const { data } = await authClient.oauth2.publicClient({
      query: { client_id: query.get("client_id") ?? "" },
    })
    return { name: data?.client_name, returnsTo: readHost(query.get("redirect_uri") ?? "") }
  },
  component: ConsentPage,
})

function readHost(uri: string): string {
  return URL.canParse(uri) ? new URL(uri).host || uri : uri
}

function ConsentPage() {
  const { name = "An agent", returnsTo } = Route.useLoaderData()
  const [error, setError] = useState<string>()

  return (
    <PromptPage
      title={`Let ${name} work on your canvases?`}
      description={
        <>
          <p>
            It can read and change every canvas as you. It has to ask you here before it deletes
            anything.
          </p>
          <p className="mt-2 break-all">After you decide, you return to {returnsTo}.</p>
        </>
      }
    >
      <ApprovalButtons
        approve="Allow"
        decline="Don't allow"
        onDecide={async (accept) => {
          const result = await authClient.oauth2.consent({ accept })
          if (result.error) setError("This request has expired. Start again from your agent.")
        }}
      />
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
    </PromptPage>
  )
}
