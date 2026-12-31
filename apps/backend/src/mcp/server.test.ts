import assert from "node:assert/strict"
import { after, describe, it } from "node:test"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { confirmationDetailsSchema } from "@workspace/commands"
import { z } from "zod"
import { createTestDatabase } from "../lib/test-database"

const { drop } = await createTestDatabase()
const { initializeHocuspocus, shutdownHocuspocus } = await import("../collaboration")
const { createCanvas, executeCanvasCommand, readCanvasDocument } = await import("../commands")
const { closeMcp, mcpRoutes } = await import("../routes")

initializeHocuspocus()
const clients: Client[] = []
after(async () => {
  await Promise.all(clients.map((client) => client.close()))
  await closeMcp()
  await shutdownHocuspocus()
  await drop()
})

const errorSchema = z.object({
  error: z.object({ code: z.string(), details: z.unknown().optional() }),
})

async function connect(answer?: () => Promise<{ action: "accept" | "decline"; confirm: boolean }>) {
  const questions: string[] = []
  const client = new Client(
    { name: "test", version: "1.0.0" },
    {
      versionNegotiation: { mode: "auto" },
      capabilities: answer ? { elicitation: { form: {} } } : {},
    }
  )
  if (answer) {
    client.setRequestHandler("elicitation/create", async ({ params }) => {
      questions.push(params.message)
      const { action, confirm } = await answer()
      return action === "accept" ? { action, content: { confirm } } : { action }
    })
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: async (url, init) => mcpRoutes.handle(new Request(url.toString(), init)),
    })
  )
  clients.push(client)

  const call = async (name: string, args: Record<string, unknown>) => {
    const { isError, content } = await client.callTool({ name, arguments: args })
    const [block] = content
    assert.ok(block.type === "text")
    if (!isError) return { ok: true as const, code: undefined, details: undefined }
    const { code, details } = errorSchema.parse(JSON.parse(block.text)).error
    return { ok: false as const, code, details }
  }
  return { call, questions }
}

async function canvasWithNote() {
  const { id } = await createCanvas({ name: "Trip" })
  await executeCanvasCommand(id, {
    commandId: "seed",
    name: "create_node",
    input: { type: "text", id: "note", position: { x: 0, y: 0 }, label: "Note" },
  })
  const notes = async () => (await readCanvasDocument(id)).nodes.map((node) => node.id)
  const deletion = { canvasId: id, commandId: "delete", input: { nodeIds: ["note"] } }
  return { id, notes, deletion }
}

describe("MCP 删除", () => {
  it("用户在客户端里同意后才删除", async () => {
    const { id, notes, deletion } = await canvasWithNote()
    const { call, questions } = await connect(async () => ({ action: "accept", confirm: true }))

    assert.equal((await call("delete_nodes", deletion)).ok, true)

    assert.deepEqual(questions, [
      `Delete 1 node ("Note") from canvas ${id}? This cannot be undone.`,
    ])
    assert.deepEqual(await notes(), [])
  })

  it("用户拒绝或没有勾选时什么都不删，模型自己带确认码也绕不过去", async () => {
    const { notes, deletion } = await canvasWithNote()
    const withoutPrompt = await connect()
    const { details } = await withoutPrompt.call("delete_nodes", deletion)
    const { confirmation } = confirmationDetailsSchema.parse(details)

    for (const answer of [
      { action: "decline" as const, confirm: false },
      { action: "accept" as const, confirm: false },
    ]) {
      const { call, questions } = await connect(async () => answer)
      const refused = await call("delete_nodes", { ...deletion, confirmation })
      assert.equal(refused.code, "NOT_CONFIRMED")
      assert.equal(questions.length, 1)
    }
    assert.deepEqual(await notes(), ["note"])
  })

  it("用户看问题时内容被别人改了，会带着新内容再问一次", async () => {
    const { id, notes, deletion } = await canvasWithNote()
    let edits = 0
    const { call, questions } = await connect(async () => {
      if (edits === 0) {
        edits += 1
        await executeCanvasCommand(id, {
          commandId: "edit",
          name: "update_node",
          input: { nodeId: "note", label: "Important" },
        })
      }
      return { action: "accept", confirm: true }
    })

    assert.equal((await call("delete_nodes", deletion)).ok, true)

    assert.deepEqual(
      questions.map((question) => question.includes("Important")),
      [false, true]
    )
    assert.deepEqual(await notes(), [])
  })

  it("客户端不会弹出确认时，拿到确认码再调用一次才删除整张画布", async () => {
    const { id } = await canvasWithNote()
    const { call } = await connect()

    const asked = await call("delete_canvas", { canvasId: id })
    assert.equal(asked.code, "CONFIRMATION_REQUIRED")
    const { confirmation } = confirmationDetailsSchema.parse(asked.details)
    assert.equal((await call("get_canvas", { canvasId: id })).ok, true)

    assert.equal((await call("delete_canvas", { canvasId: id, confirmation })).ok, true)
    assert.equal((await call("get_canvas", { canvasId: id })).code, "CANVAS_NOT_FOUND")
  })
})

it("其他网站的网页不能借用户的浏览器调用 MCP", async () => {
  const call = (origin: string) =>
    mcpRoutes.handle(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Origin: origin,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    )

  assert.equal((await call("https://evil.example")).status, 403)
  assert.equal((await call("http://localhost:3000")).status, 200)
})
