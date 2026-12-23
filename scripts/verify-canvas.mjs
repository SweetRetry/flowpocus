// Drives the real app: a person drags a node in a browser while an agent adds nodes over HTTP.
// Usage: pnpm verify:canvas [--backend-port <n>] [--web-port <n>] [--out <dir>]
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { parseArgs } from "node:util"
import { chromium } from "playwright"

const AGENT_NODES = 20
const LOCAL_FIELDS = ["selected", "dragging", "resizing", "measured"]

async function freePort() {
  const probe = createServer().listen(0)
  await once(probe, "listening")
  const { port } = probe.address()
  probe.close()
  await once(probe, "close")
  return port
}

const { values: args } = parseArgs({
  options: {
    "backend-port": { type: "string" },
    "web-port": { type: "string" },
    out: { type: "string", default: "test-results/canvas" },
  },
})
const backendPort = Number(args["backend-port"] ?? (await freePort()))
const webPort = Number(args["web-port"] ?? (await freePort()))
const backend = `http://localhost:${backendPort}`
const web = `http://localhost:${webPort}`
const out = resolve(args.out)

/** Same entry point people use, so a broken `pnpm dev` fails here too. */
function startApp() {
  const app = spawn("pnpm", ["dev"], {
    detached: true,
    env: {
      ...process.env,
      PORT: String(backendPort),
      WEB_PORT: String(webPort),
      VITE_WS_URL: `ws://localhost:${backendPort}/collaboration`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  const output = []
  app.stdout.on("data", (chunk) => output.push(chunk))
  app.stderr.on("data", (chunk) => output.push(chunk))
  return {
    output: () => Buffer.concat(output).toString(),
    running: () => app.exitCode === null,
    async stop() {
      if (app.exitCode !== null) return
      process.kill(-app.pid, "SIGINT")
      await Promise.race([once(app, "exit"), sleep(10_000)])
    },
  }
}

async function waitFor(what, check, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

async function request(path, init) {
  const response = await fetch(`${backend}${path}`, {
    ...init,
    headers: { "content-type": "application/json" },
  })
  if (!response.ok) {
    throw new Error(
      `${path} answered ${response.status}. Is PostgreSQL running and migrated (pnpm db:migrate)?`
    )
  }
  return response.json()
}

const addNode = (canvasId, id, position) =>
  request(`/api/commands/${canvasId}`, {
    method: "POST",
    body: JSON.stringify({
      commandId: `verify-${id}`,
      name: "create_node",
      input: { type: "text", id, position, content: id },
    }),
  })

async function dragUntil(page, node, isDone) {
  const box = await node.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let step = 1; !isDone(); step++) {
    await page.mouse.move(x + 60 * Math.sin(step / 9), y + 60 * Math.cos(step / 9))
    await sleep(16)
  }
  await page.mouse.move(x + 80, y + 80)
  await page.mouse.up()
}

async function launchBrowser() {
  try {
    return await chromium.launch()
  } catch (error) {
    throw new Error("Chromium is missing. Run: pnpm exec playwright install chromium", {
      cause: error,
    })
  }
}

async function verify(browser, canvasId) {
  const agentIds = Array.from({ length: AGENT_NODES }, (_, index) => `agent-${index}`)
  const readNodes = async () => (await request(`/api/canvases/${canvasId}/document`)).nodes
  const agentNodesIn = (nodes) => nodes.filter((node) => agentIds.includes(node.id)).length

  await addNode(canvasId, "person", { x: 0, y: 0 })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const pageErrors = []
  page.on("pageerror", (error) => pageErrors.push(error.message))
  await page.goto(`${web}/canvas/${canvasId}?user=alice`)
  const person = page.locator('.react-flow__node[data-id="person"]')
  await person.waitFor()

  let commandsDone = false
  const commands = Promise.all(
    agentIds.map(async (id, index) => {
      await sleep(index * 150)
      return addNode(canvasId, id, { x: (index % 5) * 300, y: 300 + Math.floor(index / 5) * 220 })
    })
  ).finally(() => {
    commandsDone = true
  })
  await dragUntil(page, person, () => commandsDone)
  const receipts = await commands
  await sleep(1000)

  const nodes = await readNodes()
  const shownInBrowser = await page.locator('.react-flow__node[data-id^="agent-"]').count()
  await page.locator(".react-flow__controls-fitview").click()
  await sleep(500)
  await page.screenshot({ path: resolve(out, "canvas.png") })

  await page.keyboard.press("ControlOrMeta+z")
  await sleep(1000)
  const afterUndo = await readNodes()
  const positionOf = (list) => list.find((node) => node.id === "person")?.position

  return {
    "every command returned a receipt": [
      receipts.filter((receipt) => receipt.status === "completed").length,
      AGENT_NODES,
    ],
    "every agent node is in the live document": [agentNodesIn(nodes), AGENT_NODES],
    "every agent node is shown in the browser": [shownInBrowser, AGENT_NODES],
    "the dragged node moved": [positionOf(nodes)?.x !== 0, true],
    "no browser-only fields are shared": [
      nodes.flatMap(Object.keys).filter((key) => LOCAL_FIELDS.includes(key)).length,
      0,
    ],
    "undo leaves agent nodes alone": [agentNodesIn(afterUndo), AGENT_NODES],
    "undo moves the dragged node back": [positionOf(afterUndo)?.x !== positionOf(nodes)?.x, true],
    "the page threw no errors": [pageErrors.length, 0],
  }
}

await mkdir(out, { recursive: true })
const app = startApp()
let browser
let canvasId
let failure
let checks = {}
try {
  await waitFor("the backend and the web app", async () => {
    if (!app.running()) throw new Error("pnpm dev exited before the app was ready")
    const responses = await Promise.all(
      [`${backend}/health`, web].map((url) => fetch(url).catch(() => null))
    )
    return responses.every((response) => response?.ok)
  })
  browser = await launchBrowser()
  canvasId = (
    await request("/api/canvases", {
      method: "POST",
      body: JSON.stringify({ name: "verify:canvas" }),
    })
  ).id
  checks = await verify(browser, canvasId)
} catch (error) {
  failure = error
} finally {
  await browser?.close()
  if (canvasId) await request(`/api/canvases/${canvasId}`, { method: "DELETE" }).catch(() => {})
  await app.stop()
}

const results = Object.entries(checks).map(([name, [actual, expected]]) => ({
  name,
  passed: actual === expected,
  actual,
  expected,
}))
const passed = !failure && results.every((result) => result.passed)
await writeFile(
  resolve(out, "result.json"),
  `${JSON.stringify({ passed, error: failure?.message, results }, null, 2)}\n`
)
await writeFile(resolve(out, "app.log"), app.output())

for (const { name, passed, actual, expected } of results) {
  console.log(`${passed ? "ok  " : "FAIL"} ${name} (${actual} of ${expected})`)
}
if (failure) console.error(failure.message)
console.log(`Evidence in ${out}`)
process.exit(passed ? 0 : 1)
