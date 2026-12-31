export interface CanvasSearch {
  user?: string
}

export function parseCanvasSearch({ user }: Record<string, unknown>): CanvasSearch {
  return typeof user === "string" && user ? { user } : {}
}
