import { randomUUID } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { parseArgs } from "node:util"
import {
  deleteCanvas,
  freePort,
  launchBrowser,
  requestJson,
  startProcess,
  waitFor,
} from "./lib/harness.mjs"

const AGENT_NODES = 20
const LOCAL_FIELDS = ["selected", "dragging", "resizing", "measured"]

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

const startApp = () =>
  startProcess("pnpm", ["dev"], {
    env: {
      PORT: String(backendPort),
      WEB_PORT: String(webPort),
      VITE_WS_URL: `ws://localhost:${backendPort}/collaboration`,
    },
  })

const request = (path, init) => requestJson(`${backend}${path}`, init)

const sendCommand = (canvasId, command) =>
  fetch(`${backend}/api/commands/${canvasId}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId: randomUUID(), ...command }),
  }).then((response) => response.json())

const addNode = (canvasId, id, position) =>
  sendCommand(canvasId, { name: "create_node", input: { type: "text", id, position, content: id } })

async function dragUntil(page, node, isDone, beforeDrop) {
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
  await sleep(300)
  const midDrag = await beforeDrop()
  await page.mouse.up()
  return midDrag
}

async function verify(browser, canvasId) {
  const agentIds = Array.from({ length: AGENT_NODES }, (_, index) => `agent-${index}`)
  const readNodes = async () => (await request(`/api/canvases/${canvasId}/document`)).nodes
  const agentNodesIn = (nodes) => nodes.filter((node) => agentIds.includes(node.id)).length

  await addNode(canvasId, "person", { x: 0, y: 0 })
  const pageErrors = []
  const openAs = async (user) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on("pageerror", (error) => pageErrors.push(error.message))
    await page.goto(`${web}/canvas/${canvasId}?user=${user}`)
    const person = page.locator('.react-flow__node[data-id="person"]')
    await person.waitFor()
    return { page, person }
  }
  const { page, person } = await openAs("alice")
  const viewer = await openAs("bob")
  const positionOf = (list) => list.find((node) => node.id === "person")?.position
  const shownAt = () => viewer.person.evaluate((node) => node.style.transform)
  const shownBeforeDrag = await shownAt()

  let commandsDone = false
  const commands = Promise.all(
    agentIds.map(async (id, index) => {
      await sleep(index * 150)
      return addNode(canvasId, id, { x: (index % 5) * 300, y: 300 + Math.floor(index / 5) * 220 })
    })
  ).finally(() => {
    commandsDone = true
  })
  const midDrag = await dragUntil(
    page,
    person,
    () => commandsDone,
    async () => ({ shown: await shownAt(), shared: positionOf(await readNodes()) })
  )
  const receipts = await commands
  await sleep(1000)

  const nodes = await readNodes()
  await page.locator(".react-flow__controls-fitview").click()
  await sleep(500)
  const shownInBrowser = await page.locator('.react-flow__node[data-id^="agent-"]').count()
  await page.screenshot({ path: resolve(out, "canvas.png") })

  await page.keyboard.press("ControlOrMeta+z")
  await sleep(1000)
  const afterUndo = await readNodes()

  const handlesAt = await person.evaluate((node) => {
    const box = node.getBoundingClientRect()
    const zoom = box.width / node.offsetWidth
    return Array.from(node.querySelectorAll(".react-flow__handle"), (handle) => {
      const { x, y, width, height } = handle.getBoundingClientRect()
      return [
        (x + width / 2 - box.x) / box.width,
        (y + height / 2 - box.y) / box.height,
        width / zoom,
      ].map((value) => Math.round(value * 100) / 100)
    }).join(" | ")
  })

  await person.getByRole("button", { name: "Edit text" }).click()
  await page.keyboard.type("typed ")
  await page.mouse.move(640, 790)
  for (let step = 0; step < 20; step++) await page.mouse.wheel(0, 300)
  await person.waitFor({ state: "detached" })
  await sleep(500)
  const typed = (await readNodes()).find((node) => node.id === "person")?.data.content

  await viewer.page.locator(".react-flow__controls-fitview").click()
  await sleep(500)
  const shownNode = (id) => viewer.page.locator(`.react-flow__node[data-id="${id}"]`)
  const shownEdges = viewer.page.locator(".react-flow__edge")
  const isShown = (locator, state) =>
    locator.waitFor({ state, timeout: 5000 }).then(
      () => true,
      () => false
    )
  await sendCommand(canvasId, {
    name: "update_node",
    input: { nodeId: "agent-0", content: "rewritten by an agent" },
  })
  const editShown = await isShown(
    shownNode("agent-0").getByText("rewritten by an agent"),
    "visible"
  )
  await sendCommand(canvasId, {
    name: "create_edge",
    input: { source: "agent-0", target: "agent-6" },
  })
  const edgeShown = await isShown(shownEdges, "attached")
  await viewer.page.screenshot({ path: resolve(out, "agent-edits.png") })

  const deletion = { name: "delete_nodes", input: { nodeIds: ["agent-0"] } }
  const { error: question } = await sendCommand(canvasId, deletion)
  await sleep(500)
  const keptUntilConfirmed = (await shownNode("agent-0").count()) === 1
  const { confirmation } = question?.details ?? {}
  await sendCommand(canvasId, { ...deletion, confirmation })
  const deletionShown =
    (await isShown(shownNode("agent-0"), "detached")) && (await isShown(shownEdges, "detached"))

  const entry = await fetch(`${web}/canvas?user=alice`, { redirect: "manual" })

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
    "a viewer sees the node move before it is dropped": [midDrag.shown !== shownBeforeDrag, true],
    "the document changes only on drop": [midDrag.shared?.x, 0],
    "one undo takes back the whole drag": [positionOf(afterUndo)?.x, 0],
    "text typed into a node that scrolls out of view is kept": [
      typed?.includes("typed ") ?? false,
      true,
    ],
    "an agent's edit is shown live": [editShown, true],
    "an agent's edge is shown live": [edgeShown, true],
    "an unconfirmed delete changes nothing": [keptUntilConfirmed, true],
    "a confirmed delete removes the node and its edge live": [deletionShown, true],
    "/canvas keeps the user": [
      entry.headers.get("location")?.endsWith("/canvas/showcase?user=alice") ?? false,
      true,
    ],
    "handles sit where withKnownLayout assumes": [handlesAt, "0,0.5,6 | 1,0.5,6"],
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
  if (canvasId) await deleteCanvas(backend, canvasId).catch(() => {})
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
