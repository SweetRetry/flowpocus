import { spawn } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:net"
import { setTimeout as sleep } from "node:timers/promises"
import { chromium } from "playwright"

export async function freePort() {
  const probe = createServer().listen(0)
  await once(probe, "listening")
  const { port } = probe.address()
  probe.close()
  await once(probe, "close")
  return port
}

export async function waitFor(what, check, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

export function startProcess(command, args, { cwd, env }) {
  const child = spawn(command, args, {
    cwd,
    detached: true,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  })
  const output = []
  child.stdout.on("data", (chunk) => output.push(chunk))
  child.stderr.on("data", (chunk) => output.push(chunk))
  return {
    output: () => Buffer.concat(output).toString(),
    running: () => child.exitCode === null,
    async stop() {
      if (child.exitCode !== null) return
      process.kill(-child.pid, "SIGINT")
      await Promise.race([once(child, "exit"), sleep(10_000)])
    },
  }
}

export async function requestJson(url, init) {
  const response = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json" },
  })
  if (!response.ok) {
    throw new Error(
      `${url} answered ${response.status}. Is PostgreSQL running and migrated (pnpm db:migrate)?`
    )
  }
  return response.json()
}

export async function deleteCanvas(backend, canvasId) {
  let query = ""
  await waitFor("the canvas to be deleted", async () => {
    const response = await fetch(`${backend}/api/canvases/${canvasId}${query}`, {
      method: "DELETE",
    })
    if (response.ok || response.status === 404) return true
    const confirmation = (await response.json()).error?.details?.confirmation
    if (confirmation) query = `?confirmation=${confirmation}`
    return false
  })
}

export async function launchBrowser() {
  try {
    return await chromium.launch()
  } catch (error) {
    throw new Error("Chromium is missing. Run: pnpm exec playwright install chromium", {
      cause: error,
    })
  }
}
