import assert from "node:assert/strict"
import { after, it } from "node:test"
import { eq } from "drizzle-orm"
import { createTestDatabase } from "../lib/test-database"

const { db, drop } = await createTestDatabase()
const { canvases } = await import("../database")
const { initializeHocuspocus, shutdownHocuspocus } = await import(".")
const { executeCanvasCommand, readCanvasDocument } = await import("../commands")

const person = { kind: "person" as const, userId: "alice", credentials: {} }

initializeHocuspocus()
after(async () => {
  await shutdownHocuspocus()
  await drop()
})

const readRow = async () => {
  const [row] = await db.select().from(canvases).where(eq(canvases.id, "canvas"))
  return row
}

it("命令返回前内容已落库，随后的读取能取回内容且不再写库", async () => {
  await db.insert(canvases).values({ id: "canvas" })
  await executeCanvasCommand(person, "canvas", {
    commandId: "command",
    name: "create_node",
    input: { type: "text", id: "note", position: { x: 1, y: 2 }, content: "kept" },
  })

  const stored = await readRow()
  assert.equal(stored.version, 1)
  assert.deepEqual(stored.nodes, [
    {
      id: "note",
      type: "text",
      position: { x: 1, y: 2 },
      width: 240,
      height: 160,
      data: { label: "Text", content: "kept" },
    },
  ])

  for (let read = 0; read < 3; read++) {
    const { nodes } = await readCanvasDocument(person, "canvas")
    assert.equal(nodes[0]?.data.content, "kept")
  }
  assert.equal((await readRow()).version, 1)
})
