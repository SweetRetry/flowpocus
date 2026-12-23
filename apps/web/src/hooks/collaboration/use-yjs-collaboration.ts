import { useMemo, useSyncExternalStore } from "react"
import { createCanvasSession } from "./canvas-session"
import { type PeerGestures, showPeerGestures } from "./shared-elements"
import type { CollaborationActions, CollaborationOptions, CollaborationState } from "./types"
import { type Peer, usePeers } from "./use-peers"

const selectGestures = (peers: Peer[]): PeerGestures =>
  Object.fromEntries(peers.flatMap(({ gestures }) => Object.entries(gestures)))

export function useYjsCollaboration({
  serverUrl,
  canvasId,
  token,
  user,
}: CollaborationOptions): CollaborationState & CollaborationActions {
  const session = useMemo(
    () => createCanvasSession({ serverUrl, canvasId, token, user }),
    [serverUrl, canvasId, token, user]
  )
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  const peerGestures = usePeers(state.awareness, selectGestures)
  const nodes = useMemo(
    () => showPeerGestures(state.nodes, peerGestures),
    [state.nodes, peerGestures]
  )
  return { ...state, nodes, ...session.actions }
}
