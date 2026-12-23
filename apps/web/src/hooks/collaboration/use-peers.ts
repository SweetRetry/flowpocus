import type { UserPresence } from "@workspace/canvas/types/collaboration"
import { useCallback, useRef, useSyncExternalStore } from "react"
import type { PeerGestures } from "./shared-elements"
import type { Awareness } from "./types"

export interface AwarenessState {
  user?: Partial<Pick<UserPresence, "id" | "name" | "color" | "kind" | "model" | "avatarUrl">>
  cursor?: { x: number; y: number } | null
  selection?: string[]
  activity?: string | null
  gestures?: PeerGestures
}

export interface Peer {
  person: UserPresence
  selection: string[]
  gestures: PeerGestures
}

function readPeers(awareness: Awareness | null): Peer[] {
  if (!awareness) return []
  const states: Map<number, AwarenessState> = awareness.getStates()
  return Array.from(states)
    .filter(([clientId]) => clientId !== awareness.clientID)
    .map(([clientId, { user, cursor, selection = [], activity, gestures = {} }]) => ({
      person: {
        clientId,
        id: user?.id ?? "unknown",
        name: user?.name ?? "Anonymous",
        color: user?.color ?? "#888",
        kind: user?.kind ?? "user",
        model: user?.model,
        avatarUrl: user?.avatarUrl,
        activity: activity ?? undefined,
        cursor: cursor ?? undefined,
      },
      selection,
      gestures,
    }))
}

export function usePeers<T>(awareness: Awareness | null, select: (peers: Peer[]) => T): T {
  const last = useRef<{ json: string; slice: T }>(undefined)

  const subscribe = useCallback(
    (onChange: () => void) => {
      awareness?.on("change", onChange)
      return () => awareness?.off("change", onChange)
    },
    [awareness]
  )
  const getSlice = () => {
    const slice = select(readPeers(awareness))
    const json = JSON.stringify(slice)
    if (last.current?.json !== json) last.current = { json, slice }
    return last.current.slice
  }

  return useSyncExternalStore(subscribe, getSlice, getSlice)
}
