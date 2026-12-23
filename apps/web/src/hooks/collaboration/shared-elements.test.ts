import { expect, test } from "bun:test"
import { type Node, NodeChangeset } from "@xyflow/react"
import * as fc from "fast-check"
import * as Y from "yjs"
import {
  type Gestures,
  readSharedElements,
  type SharedElements,
  shareGestures,
  showPeerGestures,
  updateSharedElements,
} from "./shared-elements"

const note: Node = { id: "note", type: "text", position: { x: 0, y: 0 }, data: { content: "hi" } }

function openCanvas() {
  const doc = new Y.Doc()
  const nodes: SharedElements<Node> = doc.getMap("nodes")
  return { doc, nodes }
}

function sync(from: Y.Doc, to: Y.Doc) {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from))
}

test("the author can undo a new node after another browser has measured it", () => {
  const alice = openCanvas()
  const bob = openCanvas()
  const undoManager = new Y.UndoManager([alice.nodes], { trackedOrigins: new Set(["alice"]) })

  alice.doc.transact(() => updateSharedElements<Node>(alice.nodes, () => [note]), "alice")
  sync(alice.doc, bob.doc)

  const measured = { width: 240, height: 160 }
  bob.doc.transact(
    () =>
      updateSharedElements<Node>(bob.nodes, (nodes) =>
        nodes.map((node) => ({ ...node, measured }))
      ),
    "bob"
  )
  sync(bob.doc, alice.doc)

  undoManager.undo()
  sync(alice.doc, bob.doc)

  expect([...alice.nodes.keys()]).toEqual([])
  expect([...bob.nodes.keys()]).toEqual([])
})

test("a remote edit keeps the reader's own selection and measurement", () => {
  const { doc, nodes } = openCanvas()
  const mine = { ...note, selected: true, measured: { width: 240, height: 160 } }
  doc.transact(() =>
    updateSharedElements<Node>(nodes, () => [{ ...note, position: { x: 50, y: 60 } }])
  )

  expect(readSharedElements(nodes, [mine], new Set(["note"]))).toEqual([
    {
      id: "note",
      type: "text",
      position: { x: 50, y: 60 },
      data: { content: "hi" },
      selected: true,
      measured: { width: 240, height: 160 },
    },
  ])
})

test("a drag writes the document once, on drop, and keeps edits that arrived meanwhile", () => {
  const { doc, nodes } = openCanvas()
  const gestures: Gestures = new Map()
  doc.transact(() => updateSharedElements<Node>(nodes, () => [note]))
  let updates = 0
  doc.on("update", () => updates++)
  const drag = (x: number, dragging: boolean) =>
    updateSharedElements<Node>(
      nodes,
      (current) =>
        new NodeChangeset([
          { id: "note", type: "position", position: { x, y: 0 }, dragging },
        ]).applyTo(current),
      gestures
    )

  drag(10, true)
  drag(20, true)
  expect(updates).toBe(0)
  expect(showPeerGestures<Node>([note], shareGestures(gestures))[0]?.position).toEqual({
    x: 20,
    y: 0,
  })

  nodes.set("note", { ...note, data: { content: "edited by bob" } })
  drag(30, false)

  expect(updates).toBe(2)
  expect(gestures.size).toBe(0)
  expect(nodes.get("note")).toEqual({
    id: "note",
    type: "text",
    position: { x: 30, y: 0 },
    data: { content: "edited by bob" },
  })
})

test("a resize keeps its final size, which React Flow leaves out of the last change", () => {
  const { nodes } = openCanvas()
  const gestures: Gestures = new Map()
  updateSharedElements<Node>(nodes, () => [{ ...note, width: 240, height: 160 }])
  const apply = (changes: NodeChangeset) =>
    updateSharedElements<Node>(nodes, (current) => changes.applyTo(current), gestures)
  const dimensions = { width: 300, height: 200 }

  apply(
    new NodeChangeset([
      { id: "note", type: "dimensions", dimensions, setAttributes: true, resizing: true },
    ])
  )
  expect(nodes.get("note")?.width).toBe(240)
  apply(new NodeChangeset([{ id: "note", type: "dimensions", dimensions, resizing: false }]))

  expect(nodes.get("note")).toEqual({ ...note, width: 300, height: 200 })
})

const step = fc.record({
  type: fc.constantFrom(
    "agentCreates",
    "userDrags",
    "userDrops",
    "userDeletes",
    "receive",
    "render"
  ),
  id: fc.constantFrom("a", "b", "c", "d"),
})

test("only nodes the user deleted disappear, however late remote changes arrive or render", () => {
  return fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
      const browser = openCanvas()
      const server = openCanvas()
      const created = new Set<string>()
      const deleted = new Set<string>()
      const gestures: Gestures = new Map()
      const unread = new Set<string>()
      browser.nodes.observe((event, { local }) => {
        const changed: ReadonlySet<string> = event.keysChanged
        if (!local) for (const id of changed) unread.add(id)
      })
      let view: Node[] = []
      const render = () => {
        view = readSharedElements(browser.nodes, view, unread)
        unread.clear()
      }
      const edit = (changes: NodeChangeset) => {
        view = changes.applyTo(view)
        browser.doc.transact(() =>
          updateSharedElements<Node>(browser.nodes, (nodes) => changes.applyTo(nodes), gestures)
        )
      }
      const drop = (id: string) => {
        const position = view.find((node) => node.id === id && node.dragging)?.position
        if (position) edit(new NodeChangeset([{ id, type: "position", position, dragging: false }]))
      }

      for (const [index, { type, id }] of steps.entries()) {
        if (type === "agentCreates" && !created.has(id)) {
          created.add(id)
          server.nodes.set(id, { ...note, id })
        } else if (type === "userDrags" && view.some((node) => node.id === id)) {
          const position = { x: index, y: 9 }
          edit(new NodeChangeset([{ id, type: "position", position, dragging: true }]))
        } else if (type === "userDrops") {
          drop(id)
        } else if (type === "userDeletes" && view.some((node) => node.id === id)) {
          deleted.add(id)
          edit(new NodeChangeset([{ id, type: "remove" }]))
        } else if (type === "receive") {
          sync(server.doc, browser.doc)
        } else if (type === "render") {
          render()
        }
      }
      for (const id of created) drop(id)
      sync(browser.doc, server.doc)
      sync(server.doc, browser.doc)
      render()

      const expected = [...created].filter((id) => !deleted.has(id)).sort()
      expect([...server.nodes.keys()].sort()).toEqual(expected)
      expect(view.map((node) => node.id).sort()).toEqual(expected)
      for (const { id, position } of view) {
        expect(server.nodes.get(id)?.position).toEqual(position)
      }
    })
  )
})
