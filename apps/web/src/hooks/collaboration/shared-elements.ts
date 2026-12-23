import type * as Y from "yjs"

/** What one browser knows about an element. It never enters the shared document. */
interface LocalViewState {
  selected?: boolean
  dragging?: boolean
  resizing?: boolean
  measured?: { width?: number; height?: number }
}

type CanvasElement = LocalViewState & { id: string }

type SharedElement<T extends CanvasElement> = Omit<T, keyof LocalViewState>

/** Derives the next elements from the current ones, as a React state updater does. */
export type ElementUpdate<T extends CanvasElement> = (current: T[]) => T[]

export type SharedElements<T extends CanvasElement> = Y.Map<SharedElement<T>>

function split<T extends CanvasElement>(element: T) {
  const { selected, dragging, resizing, measured, ...shared } = element
  return { shared, local: { selected, dragging, resizing, measured } }
}

/**
 * Runs the update on the live shared elements, never on React state, which can lag them.
 * An element missing from its result was therefore removed by the update itself.
 */
export function updateSharedElements<T extends CanvasElement>(
  map: SharedElements<T>,
  update: ElementUpdate<T>
): void {
  const elements = update(Array.from(map.values()) as T[])
  const ids = new Set(elements.map((element) => element.id))
  for (const id of map.keys()) {
    if (!ids.has(id)) map.delete(id)
  }

  for (const element of elements) {
    const { shared } = split(element)
    const stored = map.get(element.id)
    if (!stored || !isSameShared(stored as T, shared)) map.set(element.id, shared)
  }
}

/** Reads the shared map, keeping the view state this browser already holds in `current`. */
export function readSharedElements<T extends CanvasElement>(
  map: SharedElements<T>,
  current: T[]
): T[] {
  const localById = new Map(current.map((element) => [element.id, split(element).local]))
  return Array.from(map, ([id, stored]) => ({
    ...(split(stored as T).shared as T),
    ...localById.get(id),
  }))
}

function isSameShared<T extends CanvasElement>(stored: T, shared: SharedElement<T>): boolean {
  return JSON.stringify(split(stored).shared) === JSON.stringify(shared)
}
