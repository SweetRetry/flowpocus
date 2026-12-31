import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { z } from "zod"

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
const CREDENTIALS_PATH = join(homedir(), ".config", "flowpocus", "credentials.json")

const credentialsSchema = z.record(z.string(), z.string())
const clientSchema = z.object({ client_id: z.string() })
const deviceSchema = z.object({
  device_code: z.string(),
  user_code: z.string(),
  verification_uri_complete: z.string(),
  interval: z.number(),
})
const tokenSchema = z.union([
  z.object({ access_token: z.string() }),
  z.object({ error: z.string(), error_description: z.string().optional() }),
])

async function readCredentials(): Promise<Record<string, string>> {
  try {
    return credentialsSchema.parse(JSON.parse(await readFile(CREDENTIALS_PATH, "utf8")))
  } catch {
    return {}
  }
}

export async function readToken(server: string): Promise<string | undefined> {
  return (await readCredentials())[server]
}

async function saveToken(server: string, token: string): Promise<void> {
  const credentials = { ...(await readCredentials()), [server]: token }
  await mkdir(dirname(CREDENTIALS_PATH), { recursive: true })
  await writeFile(CREDENTIALS_PATH, JSON.stringify(credentials), { mode: 0o600 })
  await chmod(CREDENTIALS_PATH, 0o600)
}

async function post<T>(url: string, body: object, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Sign-in failed: ${await response.text()}`)
  return schema.parse(await response.json())
}

export async function login(server: string, show: (message: string) => void): Promise<void> {
  const auth = `${server}/api/auth`
  const { client_id } = await post(
    `${auth}/oauth2/register`,
    {
      client_name: "Flowpocus CLI",
      token_endpoint_auth_method: "none",
      grant_types: [DEVICE_GRANT],
    },
    clientSchema
  )
  const device = await post(
    `${auth}/device/code`,
    { client_id, scope: "openid profile", resource: `${server}/mcp` },
    deviceSchema
  )
  show(`Open ${device.verification_uri_complete} and check the code is ${device.user_code}`)

  let interval = device.interval
  for (;;) {
    await sleep(interval * 1000)
    const response = await fetch(`${auth}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: DEVICE_GRANT,
        device_code: device.device_code,
        client_id,
      }),
    })
    const token = tokenSchema.parse(await response.json())
    if ("access_token" in token) return saveToken(server, token.access_token)
    if (token.error === "slow_down") interval += 5
    else if (token.error !== "authorization_pending") {
      throw new Error(`Sign-in failed: ${token.error_description ?? token.error}`)
    }
  }
}
