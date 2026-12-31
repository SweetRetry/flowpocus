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
    headers: { "content-type": "application/json", ...init?.headers },
  })
  if (!response.ok) {
    throw new Error(
      `${url} answered ${response.status}: ${await response.text()}. Is PostgreSQL running and migrated (pnpm db:migrate)?`
    )
  }
  return response.json()
}

export const PASSWORD = "only-for-local-checks"
export const emailOf = (name) => `${name}@checks.flowpocus.local`

export async function signIn(backend, web, name) {
  const post = (path, body) =>
    fetch(`${backend}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: web },
      body: JSON.stringify(body),
    })
  const account = { email: emailOf(name), password: PASSWORD }
  let response = await post("/sign-in/email", account)
  if (!response.ok) response = await post("/sign-up/email", { name, ...account })
  if (!response.ok) throw new Error(`Could not sign in ${name}: ${await response.text()}`)
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ")
  return { cookie, origin: web }
}

export const browserCookies = (web, { cookie }) =>
  cookie.split("; ").map((pair) => {
    const [name, ...value] = pair.split("=")
    return { name, value: value.join("="), url: web }
  })

export async function authorizeAgent(backend, person, name) {
  const auth = `${backend}/api/auth`
  const post = (path, body, headers) =>
    requestJson(`${auth}${path}`, { method: "POST", headers, body: JSON.stringify(body) })
  const grant = "urn:ietf:params:oauth:grant-type:device_code"
  const { client_id } = await post("/oauth2/register", {
    client_name: name,
    token_endpoint_auth_method: "none",
    grant_types: [grant],
  })
  const { device_code, user_code } = await post("/device/code", {
    client_id,
    scope: "openid profile",
    resource: `${backend}/mcp`,
  })
  await requestJson(`${auth}/device?user_code=${user_code}`, { headers: person })
  await post("/device/approve", { userCode: user_code }, person)
  const response = await fetch(`${auth}/oauth2/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: grant, device_code, client_id }),
  })
  return { authorization: `Bearer ${(await response.json()).access_token}` }
}

export async function deleteCanvas(backend, canvasId, headers) {
  await waitFor("the canvas to be deleted", async () => {
    const response = await fetch(`${backend}/api/canvases/${canvasId}`, {
      method: "DELETE",
      headers,
    })
    return response.ok || response.status === 404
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
