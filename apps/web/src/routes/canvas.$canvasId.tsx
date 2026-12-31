import { createFileRoute } from "@tanstack/react-router"
import { hashStringToColor } from "@workspace/canvas/lib/colors"
import { CanvasEditor } from "@/components/canvas/canvas-editor"
import { API_URL, requireUser } from "@/lib/auth"

export const Route = createFileRoute("/canvas/$canvasId")({
  ssr: false,
  beforeLoad: ({ location }) => requireUser(location.href),
  loader: ({ context: { id, name } }) => ({ id, name, color: hashStringToColor(id) }),
  component: CanvasPage,
})

const serverUrl = `${API_URL.replace(/^http/, "ws")}/collaboration`

function CanvasPage() {
  const { canvasId } = Route.useParams()
  return (
    <div className="h-screen w-screen">
      <CanvasEditor canvasId={canvasId} serverUrl={serverUrl} user={Route.useLoaderData()} />
    </div>
  )
}
