import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:net"
import { after, describe, it } from "node:test"
import { HocuspocusProvider } from "@hocuspocus/provider"
import { useTestDatabase } from "./lib/test-database"

const { drop } = await useTestDatabase()
const servers: Bun.Subprocess[] = []
after(async () => {
  for (const server of servers) server.kill()
  await Promise.all(servers.map((server) => server.exited))
  await drop()
})

async function freePort(): Promise<number> {
  const probe = createServer().listen(0)
  await once(probe, "listening")
  const { port } = probe.address() as { port: number }
  probe.close()
  await once(probe, "close")
  return port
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

    // Separate canvases: a claimed one is relayed to its owner, which would check the token instead
    assert.equal(await connect(development, "dev-canvas", unsignedJwt), "rejected")
    assert.equal(await connect(production, "prod-canvas", unsignedJwt), "rejected")
    assert.equal(await connect(production, "prod-canvas", mockToken), "rejected")
  })

  it("端口已被占用时启动失败，不与另一个实例共享端口", async () => {
    const port = await startServer()

    const second = spawnServer(port)

    assert.notEqual(await Promise.race([second.exited, Bun.sleep(3000).then(() => 0)]), 0)
  })
})
