import type * as Y from "yjs"

interface LocalViewState {
  selected?: boolean
  dragging?: boolean
  resizing?: boolean
  measured?: { width?: number; height?: number }
}

interface Geometry {
  position?: { x: number; y: number }
  width?: number
  height?: number
}

type CanvasElement = LocalViewState & Geometry & { id: string }

type Gesture = Geometry & Pick<LocalViewState, "dragging" | "resizing">

export type ElementUpdate<T extends CanvasElement> = (current: T[]) => T[]

export type SharedElements<T extends CanvasElement> = Y.Map<T>

export type Gestures = Map<string, Gesture>

export type PeerGestures = Record<string, Geometry>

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

function geometryOf({ position, width, height }: Geometry): Geometry {
  return { position, width, height }
}

function isInGesture({ dragging, resizing }: LocalViewState): boolean {
  return Boolean(dragging || resizing)
}

export function updateSharedElements<T extends CanvasElement>(
  map: SharedElements<T>,
  update: ElementUpdate<T>,
  gestures: Gestures = new Map()
): void {
  const elements = update(
    Array.from(map, ([id, stored]) => {
      const gesture = gestures.get(id)
      return gesture ? { ...stored, ...gesture } : stored
    })
  )
  const ids = new Set(elements.map((element) => element.id))
  for (const id of map.keys()) {
    if (!ids.has(id)) map.delete(id)
  }
  for (const id of gestures.keys()) {
    if (!ids.has(id)) gestures.delete(id)
  }

  for (const element of elements) {
    const stored = map.get(element.id)
    if (element === stored) continue

    let shared = toShared(element)
    if (stored && isInGesture(element)) {
      const { dragging, resizing } = element
      gestures.set(element.id, { ...geometryOf(element), dragging, resizing })
      shared = { ...shared, ...geometryOf(stored) }
    } else {
      gestures.delete(element.id)
    }
    if (JSON.stringify(stored) !== JSON.stringify(shared)) map.set(element.id, shared)
  }
}

export function readSharedElements<T extends CanvasElement>(
  map: SharedElements<T>,
  current: T[],
  changed: ReadonlySet<string>
): T[] {
  const currentById = new Map(current.map((element) => [element.id, element]))
  return Array.from(map, ([id, stored]) => {
    const mine = currentById.get(id)
    if (!mine) return stored
    if (!changed.has(id)) return mine
    return { ...stored, ...toLocal(mine), ...(isInGesture(mine) && geometryOf(mine)) }
  })
}

export function shareGestures(gestures: Gestures): PeerGestures {
  return Object.fromEntries(Array.from(gestures, ([id, gesture]) => [id, geometryOf(gesture)]))
}

export function showPeerGestures<T extends CanvasElement>(elements: T[], peers: PeerGestures): T[] {
  if (Object.keys(peers).length === 0) return elements
  return elements.map((element) => {
    const held = peers[element.id]
    return held && !isInGesture(element) ? { ...element, ...held } : element
  })
}
