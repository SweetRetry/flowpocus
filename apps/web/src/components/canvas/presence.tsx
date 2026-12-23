import { ConnectionStatusBadge, UserCursors } from "@workspace/canvas/components/plugins"
import { MiniMap, type Node } from "@xyflow/react"
import { useCallback, useMemo } from "react"
import { type Peer, usePeers } from "@/hooks/collaboration"
import type { Awareness, CollaborationState } from "@/hooks/collaboration/types"

interface PresenceProps {
  awareness: Awareness | null
}

const selectCursors = (peers: Peer[]) => peers.map(({ person }) => person)

const selectPeople = (peers: Peer[]) =>
  peers.map(({ person: { clientId, name, color, model, avatarUrl } }) => ({
    key: clientId,
    name,
    color,
    model,
    avatarUrl,
  }))

const selectSelection = (peers: Peer[]) => peers.flatMap(({ selection }) => selection)

export function PeerCursors({ awareness }: PresenceProps) {
  return <UserCursors users={usePeers(awareness, selectCursors)} />
}

export function PeopleBadge({
  awareness,
  self,
  status,
  error,
}: PresenceProps & Pick<CollaborationState, "self" | "status" | "error">) {
  const others = usePeers(awareness, selectPeople)
  return (
    <ConnectionStatusBadge
      status={status}
      people={[{ key: "self", ...self }, ...others]}
      error={error}
    />
  )
}

export function PeerMiniMap({ awareness }: PresenceProps) {
  const selection = usePeers(awareness, selectSelection)
  const selected = useMemo(() => new Set(selection), [selection])
  const nodeColor = useCallback(
    (node: Node) => (selected.has(node.id) ? "var(--warning)" : "var(--secondary)"),
    [selected]
  )
  return <MiniMap nodeColor={nodeColor} />
}
