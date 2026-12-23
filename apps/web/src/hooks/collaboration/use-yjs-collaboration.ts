import { useMemo, useSyncExternalStore } from "react"
import { createCanvasSession } from "./canvas-session"
import type { CollaborationActions, CollaborationOptions, CollaborationState } from "./types"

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
  return { ...state, ...session.actions }
}
