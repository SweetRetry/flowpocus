import { useFocusModeStore } from "../stores/focus-mode-store"

export function useFocusModeActions() {
  const enterFocusMode = useFocusModeStore((s) => s.enterFocusMode)
  const exitFocusMode = useFocusModeStore((s) => s.exitFocusMode)
  return { enterFocusMode, exitFocusMode }
}

export function useFocusModeState() {
  return useFocusModeStore((s) => s.focusInfo)
}
