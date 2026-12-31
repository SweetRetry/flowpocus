import assert from "node:assert/strict"
import { after, describe, it } from "node:test"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { Elysia } from "elysia"
import { z } from "zod"
import { createTestDatabase } from "./lib/test-database"
import { authorizeAgent, type Send, signUp } from "./lib/test-identity"

const { drop } = await createTestDatabase()
const { initializeHocuspocus, shutdownHocuspocus } = await import("./collaboration")
const { approvalRoutes, authRoutes, canvasRoutes, commandRoutes, mcpRoutes } =
  await import("./routes")

initializeHocuspocus()
const clients: Client[] = []
after(async () => {
  await Promise.all(clients.map((client) => client.close()))
  await shutdownHocuspocus()
  await drop()
})

const HOST = "http://localhost:3001"
const app = new Elysia()
  .use(authRoutes)
  .use(approvalRoutes)
  .use(canvasRoutes)
  .use(commandRoutes)
  .use(mcpRoutes)
const send: Send = (path, init) => app.handle(new Request(HOST + path, init))

const resultSchema = z.looseObject({
  error: z
    .object({
      code: z.string(),
      details: z.object({ approval: z.string(), url: z.string() }).optional().catch(undefined),
    })
    .optional(),
})

const alice = await signUp(send, "alice")
const bob = await signUp(send, "bob")
const aliceAgent = await authorizeAgent(send, alice, `${HOST}/mcp`)
const otherAgent = await authorizeAgent(send, alice, `${HOST}/mcp`)

async function request(
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: object
) {
  const response = await send(path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  })
  const { error } = resultSchema.parse(await response.json())
  return { status: response.status, code: error?.code, approval: error?.details?.approval ?? "" }
}

const decide = (person: Record<string, string>, approval: string, decision: string) =>
  request(person, "POST", `/api/approvals/${approval}`, { decision })

let calls = 0
async function canvasWithNote() {
  const created = await send("/api/canvases", {
    method: "POST",
    headers: { "content-type": "application/json", ...alice },
    body: JSON.stringify({ name: "Trip" }),
  })
  const { id } = z.object({ id: z.string() }).parse(await created.json())
  const run = (headers: Record<string, string>, name: string, input: object, approval?: string) =>
    request(headers, "POST", `/api/commands/${id}`, {
      commandId: `call-${calls++}`,
      name,
      input,
      approval,
    })
  const addNote = () =>
    run(alice, "create_node", { type: "text", id: "note", position: { x: 0, y: 0 }, label: "Note" })
  await addNote()
  return {
    id,
    run,
    addNote,
    remove: (headers: Record<string, string>, approval?: string) =>
      run(headers, "delete_nodes", { nodeIds: ["note"] }, approval),
    notes: async () => {
      const response = await send(`/api/canvases/${id}/document`, { headers: alice })
      return z.object({ nodes: z.array(z.unknown()) }).parse(await response.json()).nodes.length
    },
  }
}

describe("Agent 删除要由本人在浏览器里批准", () => {
  it("批准后带着 id 再请求一次才会删除，这个 id 只能用一次", async () => {
    const { remove, notes, addNote } = await canvasWithNote()

    const asked = await remove(aliceAgent)
    assert.equal(asked.code, "APPROVAL_REQUIRED")
    assert.equal((await remove(aliceAgent, asked.approval)).code, "APPROVAL_PENDING")
    assert.equal(await notes(), 1)

    assert.equal((await decide(alice, asked.approval, "approved")).status, 200)
    assert.equal((await remove(aliceAgent, asked.approval)).status, 200)
    assert.equal(await notes(), 0)

    await addNote()
    assert.equal((await remove(aliceAgent, asked.approval)).code, "APPROVAL_REQUIRED")
    assert.equal(await notes(), 1)
  })

  it("Agent 的令牌和别的用户都不能批准", async () => {
    const { remove, notes } = await canvasWithNote()
    const { approval } = await remove(aliceAgent)

    assert.equal((await decide(aliceAgent, approval, "approved")).code, "PERSON_REQUIRED")
    assert.equal((await decide(bob, approval, "approved")).status, 409)
    assert.equal((await decide({}, approval, "approved")).code, "SIGN_IN_REQUIRED")
    assert.equal((await remove(aliceAgent, approval)).code, "APPROVAL_PENDING")
    assert.equal(await notes(), 1)
  })

  it("批准只对当时的内容和发起请求的 Agent 有效", async () => {
    const { run, remove, notes } = await canvasWithNote()
    const { approval } = await remove(aliceAgent)
    await decide(alice, approval, "approved")

    assert.equal((await remove(otherAgent, approval)).code, "APPROVAL_REQUIRED")
    await run(alice, "update_node", { nodeId: "note", content: "Someone kept writing" })
    assert.equal((await remove(aliceAgent, approval)).code, "APPROVAL_REQUIRED")
    assert.equal(await notes(), 1)
  })

  it("拒绝后不能再改成批准", async () => {
    const { remove, notes } = await canvasWithNote()
    const { approval } = await remove(aliceAgent)

    await decide(alice, approval, "declined")
    assert.equal((await decide(alice, approval, "approved")).code, "APPROVAL_CLOSED")
    assert.equal((await remove(aliceAgent, approval)).code, "APPROVAL_DECLINED")
    assert.equal(await notes(), 1)
  })

  it("本人在网页里删除不需要批准，没登录的人什么都做不了", async () => {
    const { id, remove, notes } = await canvasWithNote()

    assert.equal((await remove({})).code, "SIGN_IN_REQUIRED")
    assert.equal((await remove({ ...alice, origin: "http://localhost:4000" })).status, 401)
    assert.equal(await notes(), 1)

    assert.equal((await remove(alice)).status, 200)
    assert.equal(await notes(), 0)
    assert.equal((await request(alice, "DELETE", `/api/canvases/${id}`)).status, 200)
  })
})

describe("MCP", () => {
  async function connect(whenAsked?: (url: string) => Promise<"accept" | "decline">) {
    const urls: string[] = []
    const client = new Client(
      { name: "test", version: "1.0.0" },
      {
        versionNegotiation: { mode: "auto" },
        capabilities: whenAsked ? { elicitation: { url: {} } } : {},
      }
    )
    if (whenAsked) {
      client.setRequestHandler("elicitation/create", async ({ params }) => {
        assert.ok(params.mode === "url")
        urls.push(params.url)
        return { action: await whenAsked(params.url) }
      })
    }
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${HOST}/mcp`), {
        requestInit: { headers: aliceAgent },
        fetch: async (url, init) => app.handle(new Request(url.toString(), init)),
      })
    )
    clients.push(client)
    const call = async (name: string, args: Record<string, unknown>) => {
      const { content } = await client.callTool({ name, arguments: args })
      const [block] = content
      assert.ok(block.type === "text")
      return resultSchema.parse(JSON.parse(block.text)).error
    }
    return { call, urls }
  }
  const approvalIn = (url: string) => url.split("/").at(-1) ?? ""

  it("客户端打开批准页，用户批准后同一次调用就完成删除", async () => {
    const { id, notes } = await canvasWithNote()
    const { call, urls } = await connect(async (url) => {
      setTimeout(() => {
        decide(alice, approvalIn(url), "approved").catch(assert.ifError)
      }, 300)
      return "accept"
    })

    const deletion = { canvasId: id, commandId: "delete", input: { nodeIds: ["note"] } }
    assert.equal(await call("delete_nodes", deletion), undefined)

    assert.equal(urls.length, 1)
    assert.equal(await notes(), 0)
  })

  it("用户拒绝打开页面时什么都不删", async () => {
    const { id, notes } = await canvasWithNote()
    const { call } = await connect(async () => "decline")

    const deletion = { canvasId: id, commandId: "delete", input: { nodeIds: ["note"] } }
    assert.equal((await call("delete_nodes", deletion))?.code, "APPROVAL_DECLINED")
    assert.equal(await notes(), 1)
  })

  it("客户端打不开网址时，把批准 id 交给 Agent 分两次完成", async () => {
    const { id } = await canvasWithNote()
    const { call } = await connect()

    const asked = await call("delete_canvas", { canvasId: id })
    assert.equal(asked?.code, "APPROVAL_REQUIRED")
    const approval = asked.details?.approval ?? ""
    await decide(alice, approval, "approved")

    assert.equal(await call("delete_canvas", { canvasId: id, approval }), undefined)
    assert.equal((await call("get_canvas", { canvasId: id }))?.code, "CANVAS_NOT_FOUND")
  })

  it("没有令牌会得到登录指引，其他网站的网页会被拒绝", async () => {
    const list = (headers: Record<string, string>) =>
      send("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })

    const anonymous = await list({})
    assert.equal(anonymous.status, 401)
    assert.match(anonymous.headers.get("www-authenticate") ?? "", /resource_metadata=/)
    assert.equal((await list(alice)).status, 401)
    assert.equal((await list(aliceAgent)).status, 200)
    assert.equal((await list({ ...aliceAgent, origin: "https://evil.example" })).status, 403)
  })
})
