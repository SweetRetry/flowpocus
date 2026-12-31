import { createFileRoute, redirect } from "@tanstack/react-router"
import { parseCanvasSearch } from "@/lib/canvas-search"

export const Route = createFileRoute("/canvas/")({
  validateSearch: parseCanvasSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/canvas/$canvasId", params: { canvasId: "showcase" }, search })
  },
})
