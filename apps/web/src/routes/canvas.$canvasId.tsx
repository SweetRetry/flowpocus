import { createFileRoute, redirect } from "@tanstack/react-router"
import { useMemo } from "react"
import { CanvasEditor } from "@/components/canvas/canvas-editor"
import { getMockSession } from "@/lib/auth"

interface CanvasSearch {
  user?: string
}

export const Route = createFileRoute("/canvas/$canvasId")({
  validateSearch: ({ user }: Record<string, unknown>): CanvasSearch =>
    typeof user === "string" && user ? { user } : {},
  beforeLoad: ({ params, search }) => {
    if (!search.user) {
      throw redirect({
        to: "/canvas/$canvasId",
        params,
        search: { user: generateUserId() },
        replace: true,
      })
    }
  },
  component: CanvasPage,
})

function generateUserId(): string {
  return `user-${Math.random().toString(36).slice(2, 8)}`
}

function CanvasPage() {
  const { canvasId } = Route.useParams()
  const { user } = Route.useSearch()
  const session = useMemo(() => getMockSession(user), [user])

  return (
    <div className="h-screen w-screen">
      <CanvasEditor
        canvasId={canvasId}
        serverUrl={import.meta.env.VITE_WS_URL ?? "ws://localhost:3001/collaboration"}
        token={session.token}
        user={session.user}
      />
    </div>
  )
}
