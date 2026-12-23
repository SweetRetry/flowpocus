import { expect, test } from "bun:test"
import type { Node } from "@xyflow/react"
import * as Y from "yjs"
import { readSharedElements, type SharedElements, writeSharedElements } from "./shared-elements"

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

  alice.doc.transact(() => writeSharedElements(alice.nodes, [note]), "alice")
  sync(alice.doc, bob.doc)

  const measuredByBob = readSharedElements(bob.nodes, []).map((node) => ({
    ...node,
    measured: { width: 240, height: 160 },
  }))
  bob.doc.transact(() => writeSharedElements(bob.nodes, measuredByBob), "bob")
  sync(bob.doc, alice.doc)

  undoManager.undo()
  sync(alice.doc, bob.doc)

  expect([...alice.nodes.keys()]).toEqual([])
  expect([...bob.nodes.keys()]).toEqual([])
})

test("a remote edit keeps the reader's own selection and measurement", () => {
  const { doc, nodes } = openCanvas()
  const mine = { ...note, selected: true, measured: { width: 240, height: 160 } }
  doc.transact(() => writeSharedElements(nodes, [{ ...note, position: { x: 50, y: 60 } }]))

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
