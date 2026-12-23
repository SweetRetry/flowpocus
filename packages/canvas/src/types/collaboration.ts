export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error"

export interface UserPresence {
  clientId: number
  id: string
  name: string
  color: string
  kind: "user" | "agent"
  model?: string
  avatarUrl?: string
  activity?: string
  cursor?: { x: number; y: number }
  selection?: string[]
}
