import type * as Y from "yjs"

interface LocalViewState {
  selected?: boolean
  dragging?: boolean
  resizing?: boolean
  measured?: { width?: number; height?: number }
}

type CanvasElement = LocalViewState & { id: string }

export type ElementUpdate<T extends CanvasElement> = (current: T[]) => T[]

export type SharedElements<T extends CanvasElement> = Y.Map<T>

function toShared<T extends CanvasElement>(element: T): T {
  const shared = { ...element }
  delete shared.selected
  delete shared.dragging
  delete shared.resizing
  delete shared.measured
  return shared
}

function toLocal({ selected, dragging, resizing, measured }: CanvasElement): LocalViewState {
  return { selected, dragging, resizing, measured }
}

export function updateSharedElements<T extends CanvasElement>(
  map: SharedElements<T>,
  update: ElementUpdate<T>
): void {
  const elements = update(Array.from(map.values()))
  const ids = new Set(elements.map((element) => element.id))
  for (const id of map.keys()) {
    if (!ids.has(id)) map.delete(id)
  }

  for (const element of elements) {
    const shared = toShared(element)
    const stored = map.get(element.id)
    if (!stored || !isSameShared(stored, shared)) map.set(element.id, shared)
  }
}

export function readSharedElements<T extends CanvasElement>(
  map: SharedElements<T>,
  current: T[]
): T[] {
  const localById = new Map(current.map((element) => [element.id, toLocal(element)]))
  return Array.from(map, ([id, stored]) => ({
    ...toShared(stored),
    ...localById.get(id),
  }))
}

function isSameShared<T extends CanvasElement>(stored: T, shared: T): boolean {
  return JSON.stringify(toShared(stored)) === JSON.stringify(shared)
}
