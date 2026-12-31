import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:net"
import { after, describe, it } from "node:test"
import { HocuspocusProvider } from "@hocuspocus/provider"
import { z } from "zod"
import { createTestDatabase } from "./lib/test-database"

const failureSchema = z.object({
  error: z
    .object({
      code: z.string(),
      details: z.object({ confirmation: z.string() }).optional(),
    })
    .optional(),
})

const { drop } = await createTestDatabase()
const servers: Bun.Subprocess[] = []
after(async () => {
  for (const server of servers) server.kill()
  await Promise.all(servers.map((server) => server.exited))
  await drop()
})

async function freePort(): Promise<number> {
  const probe = createServer().listen(0)
  await once(probe, "listening")
  const address = probe.address()
  assert.ok(address && typeof address === "object")
  probe.close()
  await once(probe, "close")
  return address.port
}

function spawnServer(port: number, env: Record<string, string> = {}) {
  const server = Bun.spawn(["bun", "src/index.ts"], {
    cwd: `${import.meta.dir}/..`,
    env: { ...process.env, PORT: String(port), LOG_LEVEL: "error", ...env },
    stdout: "ignore",
    stderr: "ignore",
  })
  servers.push(server)
  return server
}

async function startServer(env?: Record<string, string>): Promise<number> {
  const port = await freePort()
  spawnServer(port, env)
  for (let attempt = 0; attempt < 100; attempt++) {
    const response = await fetch(`http://localhost:${port}/health`).catch(() => null)
    if (response?.ok) return port
    await Bun.sleep(50)
  }
  throw new Error("Server did not become healthy")
}

function connect(port: number, canvasId: string, token: string): Promise<"accepted" | "rejected"> {
  return new Promise((resolve) => {
    const settle = (outcome: "accepted" | "rejected") => {
      resolve(outcome)
      setTimeout(() => provider.destroy(), 0)
    }
    const provider = new HocuspocusProvider({
      url: `ws://localhost:${port}/collaboration/${canvasId}`,
      name: canvasId,
      token,
      onAuthenticated: () => settle("accepted"),
      onAuthenticationFailed: () => settle("rejected"),
    })
  })
}

const encode = (payload: object) => Buffer.from(JSON.stringify(payload)).toString("base64")
const mockToken = `mock.${encode({ sub: "alice" })}.dev-signature`
const unsignedJwt = `${encode({ alg: "none" })}.${encode({ sub: "admin" })}.not-a-signature`

describe("collaboration server", () => {
  it("多个客户端同时首次打开同一个画布，全部连接成功", async () => {
    const port = await startServer()

    for (let round = 0; round < 5; round++) {
      const clients = Array.from({ length: 6 }, () => connect(port, `new-${round}`, mockToken))
      assert.deepEqual(await Promise.all(clients), Array(6).fill("accepted"))
    }
  })

  it("没有验证过签名的令牌不能登录，生产环境也不接受 mock 令牌", async () => {
    const development = await startServer()
    const production = await startServer({ NODE_ENV: "production" })

    assert.equal(await connect(development, "dev-canvas", unsignedJwt), "rejected")
    assert.equal(await connect(production, "prod-canvas", unsignedJwt), "rejected")
    assert.equal(await connect(production, "prod-canvas", mockToken), "rejected")
  })

  it("有人开着画布时不能删除，关掉后才可以", async () => {
    const port = await startServer()
    const url = `http://localhost:${port}/api/canvases/open-canvas`
    const remove = async (query = "") => {
      const response = await fetch(`${url}${query}`, { method: "DELETE" })
      return failureSchema.parse(await response.json()).error
    }
    const provider = await new Promise<HocuspocusProvider>((resolve) => {
      const joining: HocuspocusProvider = new HocuspocusProvider({
        url: `ws://localhost:${port}/collaboration/open-canvas`,
        name: "open-canvas",
        token: mockToken,
        onSynced: () => resolve(joining),
      })
    })

    assert.equal((await remove())?.code, "CANVAS_IN_USE")

    provider.destroy()
    let refusal = await remove()
    for (let attempt = 0; attempt < 100 && refusal?.code === "CANVAS_IN_USE"; attempt++) {
      await Bun.sleep(50)
      refusal = await remove()
    }
    assert.equal(refusal?.code, "CONFIRMATION_REQUIRED")
    assert.equal(await remove(`?confirmation=${refusal.details?.confirmation}`), undefined)
    assert.equal((await fetch(url)).status, 404)
  })

  it("端口已被占用时启动失败，不与另一个实例共享端口", async () => {
    const port = await startServer()

    const second = spawnServer(port)

    assert.notEqual(await Promise.race([second.exited, Bun.sleep(3000).then(() => 0)]), 0)
  })
})
