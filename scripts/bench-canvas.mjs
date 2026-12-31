import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { connect, createServer } from "node:net"
import { dirname, resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { parseArgs } from "node:util"
import { HocuspocusProvider } from "@hocuspocus/provider"
import * as Y from "yjs"
import {
  browserCookies,
  deleteCanvas,
  freePort,
  launchBrowser,
  requestJson,
  signIn,
  startProcess,
  waitFor,
} from "./lib/harness.mjs"

const { values: args } = parseArgs({
  options: {
    app: { type: "string", default: "." },
    runs: { type: "string", default: "5" },
    nodes: { type: "string", default: "1000" },
    out: { type: "string", default: "test-results/bench/result.json" },
  },
})
const appDir = resolve(args.app)
const NODES = Number(args.nodes)
const COMMANDS = 50
const READS = 20
const PEERS = 5
const GESTURE_MS = 3000

function createRandom(seed) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const random = createRandom(1)
const pick = (list) => list[Math.floor(random() * list.length)]
const VOCABULARY = Array.from({ length: 4000 }, () =>
  Array.from(
    { length: 1 + Math.floor(random() * 4) },
    () => pick(Array.from("bcdfghklmnprstvw")) + pick(Array.from("aeiou"))
  ).join("")
)

function markdown(label, bytes) {
  let text = `## ${label}\n\n- **bold** item\n- [link](https://example.com)\n\n`
  while (text.length < bytes) {
    text += `${VOCABULARY[Math.floor(VOCABULARY.length ** random()) - 1]} `
  }
  return text.slice(0, bytes)
}
const socketAs = (headers) =>
  class extends WebSocket {
    constructor(url) {
      super(url, { headers })
    }
  }

async function startMeter(targetPort) {
  const connections = []
  const server = createServer((client) => {
    const counted = { up: 0, down: 0 }
    const upstream = connect(targetPort, "localhost")
    client.once("data", (chunk) => {
      if (/^upgrade: websocket/im.test(chunk.toString("latin1"))) connections.push(counted)
    })
    client.on("data", (chunk) => {
      counted.up += chunk.length
    })
    upstream.on("data", (chunk) => {
      counted.down += chunk.length
    })
    client.pipe(upstream).pipe(client)
    client.on("error", () => upstream.destroy())
    upstream.on("error", () => client.destroy())
  })
  const port = await freePort()
  server.listen(port)
  return { port, connections, close: () => server.close() }
}

async function joinCanvas(backendPort, canvasId, person) {
  const document = new Y.Doc()
  const provider = await new Promise((done) => {
    const joining = new HocuspocusProvider({
      url: `ws://localhost:${backendPort}/collaboration/${canvasId}`,
      name: canvasId,
      document,
      WebSocketPolyfill: socketAs(person),
      onSynced: () => done(joining),
    })
  })
  return { document, provider, size: () => Y.encodeStateAsUpdate(document).length }
}

const columns = Math.ceil(Math.sqrt(NODES))
const seedNode = (index) => ({
  id: `n${index}`,
  type: "text",
  position: { x: (index % columns) * 300, y: Math.floor(index / columns) * 220 },
  width: 240,
  height: 160,
  data: { label: `Text ${index}`, content: markdown(`Node ${index}`, 1000) },
})

function seed({ document }) {
  document.transact(() => {
    const nodes = document.getMap("nodes")
    const edges = document.getMap("edges")
    for (let index = 0; index < NODES; index++) nodes.set(`n${index}`, seedNode(index))
    for (let index = 1; index < NODES; index++) {
      const id = `e${index}`
      edges.set(id, { id, source: `n${index - 1}`, target: `n${index}` })
    }
  })
}

async function openPage(browser, url, person) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.addCookies(browserCookies(web, person))
  const page = await context.newPage()
  const session = await context.newCDPSession(page)
  await session.send("Performance.enable")
  const busyMs = async () => {
    const { metrics } = await session.send("Performance.getMetrics")
    return metrics.find((metric) => metric.name === "TaskDuration").value * 1000
  }
  const startedAt = performance.now()
  await page.goto(url)
  await page.locator(".react-flow__node").first().waitFor({ timeout: 120_000 })
  const firstNodeMs = performance.now() - startedAt
  let settled = await busyMs()
  for (;;) {
    await sleep(500)
    const now = await busyMs()
    if (now - settled < 25) break
    settled = now
  }
  return { page, context, busyMs, firstNodeMs, loadBusyMs: settled }
}

async function measureBusy(pages, work) {
  const startedAt = performance.now()
  const before = await Promise.all(pages.map((page) => page.busyMs()))
  const value = await work()
  const seconds = (performance.now() - startedAt) / 1000
  const after = await Promise.all(pages.map((page) => page.busyMs()))
  return { busy: after.map((total, index) => total - before[index]), seconds, value }
}

async function repeatInput(send) {
  const startedAt = performance.now()
  let step = 0
  while (performance.now() - startedAt < GESTURE_MS) {
    await send(++step)
    await sleep(16)
  }
  return step
}

async function drag(page, x, y) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  const moves = await repeatInput((step) =>
    page.mouse.move(x + 60 * Math.sin(step / 9), y + 60 * Math.cos(step / 9))
  )
  await page.mouse.move(x + 20, y + 20)
  await page.mouse.up()
  await sleep(500)
  return moves
}

async function centerOfNodeInView(page) {
  return page.evaluate(() => {
    for (const node of document.querySelectorAll(".react-flow__node")) {
      const box = node.getBoundingClientRect()
      if (box.x > 400 && box.y > 250 && box.right < 900 && box.bottom < 650) {
        return { id: node.dataset.id, x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
    }
    throw new Error("No node in view")
  })
}

async function emptyPointNear(page, x, y) {
  return page.evaluate(
    ([x, y]) => {
      for (let radius = 0; radius < 300; radius += 4) {
        for (const [dx, dy] of [
          [radius, 0],
          [0, radius],
          [radius, radius],
          [-radius, 0],
          [0, -radius],
        ]) {
          const hit = document.elementFromPoint(x + dx, y + dy)
          if (hit?.classList.contains("react-flow__pane")) return [x + dx, y + dy]
        }
      }
      throw new Error("No empty canvas in view")
    },
    [x, y]
  )
}

async function measure(browser, { backend, backendPort, web, meter }) {
  const people = await Promise.all(["alice", "bob"].map((name) => signIn(backend, web, name)))
  const [aliceAccount, bobAccount] = people
  const { id: canvasId } = await requestJson(`${backend}/api/canvases`, {
    method: "POST",
    headers: aliceAccount,
    body: JSON.stringify({ name: "bench:canvas" }),
  })
  const clients = []
  const pages = []
  const result = {}
  try {
    const observer = await joinCanvas(backendPort, canvasId, aliceAccount)
    clients.push(observer)
    seed(observer)
    await sleep(4000)

    const command = (index) =>
      requestJson(`${backend}/api/commands/${canvasId}`, {
        method: "POST",
        headers: aliceAccount,
        body: JSON.stringify({
          commandId: `bench-${index}`,
          name: "create_node",
          input: {
            type: "text",
            position: { x: (index % columns) * 300, y: -220 * (1 + Math.floor(index / columns)) },
            content: markdown(`Agent ${index}`, 2000),
          },
        }),
      })
    const sizeBeforeCommands = observer.size()
    await Promise.all(Array.from({ length: COMMANDS }, (_, index) => command(index)))
    await sleep(1000)
    result["doc bytes per agent node"] = (observer.size() - sizeBeforeCommands) / COMMANDS
    result["doc bytes"] = observer.size()

    const readVersion = async () => {
      const { data } = await requestJson(`${backend}/api/canvases?limit=100`, {
        headers: aliceAccount,
      })
      return data.find((canvas) => canvas.id === canvasId).version
    }
    await sleep(3500)
    const versionBefore = await readVersion()
    const readsStartedAt = performance.now()
    for (let index = 0; index < READS; index++) {
      await requestJson(`${backend}/api/canvases/${canvasId}/document`, { headers: aliceAccount })
    }
    result["live read ms"] = (performance.now() - readsStartedAt) / READS
    result["database writes per live read"] = ((await readVersion()) - versionBefore) / READS
    const readModel = await fetch(`${backend}/api/canvases/${canvasId}`, { headers: aliceAccount })
    result["GET /api/canvases/:id bytes"] = (await readModel.arrayBuffer()).byteLength

    const firstConnection = meter.connections.length
    const alice = await openPage(browser, `${web}/canvas/${canvasId}`, aliceAccount)
    pages.push(alice)
    const aliceWire = meter.connections[firstConnection]
    result["initial sync wire bytes"] = aliceWire.down
    result["load: first node ms"] = alice.firstNodeMs
    result["load: main thread ms"] = alice.loadBusyMs
    result["load: DOM elements"] = await alice.page.evaluate(
      () => document.querySelectorAll("*").length
    )
    const bob = await openPage(browser, `${web}/canvas/${canvasId}`, bobAccount)
    pages.push(bob)
    const bobWire = meter.connections[firstConnection + 1]
    await sleep(500)

    const gesture = async (name, x, y) => {
      const size = observer.size()
      const [up, down] = [aliceWire.up, bobWire.down]
      const {
        busy: [dragging, watching],
        seconds,
        value: moves,
      } = await measureBusy([alice, bob], () => drag(alice.page, x, y))
      result[`${name}: upload bytes per move`] = (aliceWire.up - up) / moves
      result[`${name}: bytes to each viewer per move`] = (bobWire.down - down) / moves
      result[`${name}: doc growth bytes`] = observer.size() - size
      result[`${name}: main thread ms per move, dragging`] = dragging / moves
      result[`${name}: main thread ms/s, watching`] = watching / seconds
    }

    const single = await centerOfNodeInView(alice.page)
    await gesture("drag 1 node", single.x, single.y)

    await alice.page.mouse.move(...(await emptyPointNear(alice.page, 200, 600)))
    await alice.page.mouse.down()
    await alice.page.mouse.move(640, 400, { steps: 5 })
    await alice.page.mouse.move(1000, 150, { steps: 5 })
    await alice.page.mouse.up()
    await sleep(500)
    const selected = await alice.page.locator(".react-flow__node.selected").count()
    if (selected < 5) throw new Error(`Box selection caught only ${selected} nodes`)
    result["nodes in the group drag"] = selected
    await gesture("drag group", 640, 400)

    await alice.page.mouse.click(...(await emptyPointNear(alice.page, 200, 600)))
    const peers = await Promise.all(
      Array.from({ length: PEERS }, (_, index) =>
        joinCanvas(backendPort, canvasId, people[index % people.length])
      )
    )
    clients.push(...peers)
    await sleep(1000)
    const cursors = await measureBusy([alice], async () => {
      for (let step = 0; step < GESTURE_MS / 40; step++) {
        for (const [index, { provider }] of peers.entries()) {
          provider.awareness.setLocalState({
            user: { id: `peer-${index}`, name: `Peer ${index}`, color: "#888888", kind: "user" },
            cursor: { x: step * 10, y: index * 100 },
            selection: [],
          })
        }
        await sleep(40)
      }
    })
    result["5 cursors moving: main thread ms/s"] = cursors.busy[0] / cursors.seconds

    await alice.page.mouse.move(640, 400)
    const pan = await measureBusy([alice], () =>
      repeatInput((step) => alice.page.mouse.wheel(step % 100 < 50 ? 30 : -30, 10))
    )
    result["pan: main thread ms per wheel event"] = pan.busy[0] / pan.value
  } finally {
    for (const { context } of pages) await context.close()
    for (const { provider } of clients) provider.destroy()
    await deleteCanvas(backend, canvasId, aliceAccount)
  }
  return result
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]

const [backendPort, webPort] = [await freePort(), await freePort()]
const meter = await startMeter(backendPort)
const backend = `http://localhost:${backendPort}`
const web = `http://localhost:${webPort}`
execFileSync("pnpm", ["build"], {
  cwd: resolve(appDir, "apps/web"),
  env: { ...process.env, VITE_API_URL: `http://localhost:${meter.port}` },
  stdio: "ignore",
})
const processes = [
  startProcess("bun", ["src/index.ts"], {
    cwd: resolve(appDir, "apps/backend"),
    env: { PORT: String(backendPort), WEB_URL: web, LOG_LEVEL: "error" },
  }),
  startProcess("pnpm", ["start"], {
    cwd: resolve(appDir, "apps/web"),
    env: { PORT: String(webPort) },
  }),
]
let browser
try {
  await waitFor("the backend and the web app", async () => {
    const responses = await Promise.all(
      [`${backend}/health`, web].map((url) => fetch(url).catch(() => null))
    )
    return responses.every((response) => response?.ok)
  })
  browser = await launchBrowser()
  const runs = []
  for (let run = 0; run < Number(args.runs); run++) {
    runs.push(await measure(browser, { backend, backendPort, web, meter }))
    console.log(`run ${run + 1} of ${args.runs} done`)
  }
  const medians = Object.fromEntries(
    Object.keys(runs[0]).map((name) => [name, median(runs.map((run) => run[name]))])
  )
  await mkdir(dirname(resolve(args.out)), { recursive: true })
  await writeFile(
    resolve(args.out),
    `${JSON.stringify({ nodes: NODES, medians, runs }, null, 2)}\n`
  )
  for (const [name, value] of Object.entries(medians)) {
    console.log(`${name.padEnd(48)} ${Math.round(value * 100) / 100}`)
  }
} catch (error) {
  console.error(
    processes
      .map((child) => child.output())
      .join("\n")
      .slice(-4000)
  )
  throw error
} finally {
  await browser?.close()
  for (const child of processes) await child.stop()
  meter.close()
}
