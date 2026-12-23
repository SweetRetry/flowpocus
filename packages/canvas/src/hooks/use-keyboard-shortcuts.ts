import { type RefCallback, useCallback } from "react"

export interface KeyboardShortcutsOptions {
  onUndo?: () => void
  onRedo?: () => void
}

export function useKeyboardShortcuts({
  onUndo,
  onRedo,
}: KeyboardShortcutsOptions): RefCallback<Element> {
  return useCallback(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isMod = event.ctrlKey || event.metaKey

      if (isMod && event.key === "z" && !event.shiftKey) {
        event.preventDefault()
        onUndo?.()
        return
      }

      if ((isMod && event.shiftKey && event.key === "z") || (isMod && event.key === "y")) {
        event.preventDefault()
        onRedo?.()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [onUndo, onRedo])
}
