import { expect, test } from "bun:test"
import { type Node, NodeChangeset } from "@xyflow/react"
import * as fc from "fast-check"
import * as Y from "yjs"
import { readSharedElements, type SharedElements, updateSharedElements } from "./shared-elements"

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

  expect(readSharedElements(nodes, [mine])).toEqual([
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

const step = fc.record({
  type: fc.constantFrom("agentCreates", "userDrags", "userDeletes", "receive", "render"),
  id: fc.constantFrom("a", "b", "c", "d"),
})

test("only nodes the user deleted disappear, however late remote changes arrive or render", () => {
  return fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
      const browser = openCanvas()
      const server = openCanvas()
      const created = new Set<string>()
      const deleted = new Set<string>()
      let view: Node[] = []
      const render = () => {
        view = readSharedElements(browser.nodes, view)
      }
      const edit = (changes: NodeChangeset) => {
        view = changes.applyTo(view)
        updateSharedElements<Node>(browser.nodes, (nodes) => changes.applyTo(nodes))
      }

      for (const { type, id } of steps) {
        if (type === "agentCreates" && !created.has(id)) {
          created.add(id)
          server.nodes.set(id, { ...note, id })
        } else if (type === "userDrags") {
          edit(new NodeChangeset([{ id, type: "position", position: { x: 9, y: 9 } }]))
        } else if (type === "userDeletes" && view.some((node) => node.id === id)) {
          deleted.add(id)
          edit(new NodeChangeset([{ id, type: "remove" }]))
        } else if (type === "receive") {
          sync(server.doc, browser.doc)
        } else if (type === "render") {
          render()
        }
      }
      sync(browser.doc, server.doc)
      sync(server.doc, browser.doc)
      render()

      const expected = [...created].filter((id) => !deleted.has(id)).sort()
      expect([...server.nodes.keys()].sort()).toEqual(expected)
      expect(view.map((node) => node.id).sort()).toEqual(expected)
    })
  )
})
