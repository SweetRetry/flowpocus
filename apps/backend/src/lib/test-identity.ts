import { z } from "zod"

const WEB = "http://localhost:3000"
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"

export type Send = (path: string, init?: RequestInit) => Promise<Response>

async function read<T>(schema: z.ZodType<T>, response: Response): Promise<T> {
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return schema.parse(await response.json())
}

const json = (body: object, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", origin: WEB, ...headers },
  body: JSON.stringify(body),
})

export async function signUp(send: Send, name: string): Promise<Record<string, string>> {
  const response = await send(
    "/api/auth/sign-up/email",
    json({ name, email: `${name}@example.com`, password: "correct horse battery" })
  )
  if (!response.ok) throw new Error(`Sign-up failed: ${await response.text()}`)
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ")
  return { cookie, origin: WEB }
}

export async function authorizeAgent(
  send: Send,
  person: Record<string, string>,
  resource: string
): Promise<Record<string, string>> {
  const { client_id } = await read(
    z.object({ client_id: z.string() }),
    await send(
      "/api/auth/oauth2/register",
      json({
        client_name: "Test agent",
        token_endpoint_auth_method: "none",
        grant_types: [DEVICE_GRANT],
      })
    )
  )
  const { device_code, user_code } = await read(
    z.object({ device_code: z.string(), user_code: z.string() }),
    await send("/api/auth/device/code", json({ client_id, resource, scope: "openid profile" }))
  )
  await send(`/api/auth/device?user_code=${user_code}`, { headers: person })
  await read(
    z.unknown(),
    await send("/api/auth/device/approve", json({ userCode: user_code }, person))
  )
  const { access_token } = await read(
    z.object({ access_token: z.string() }),
    await send("/api/auth/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: DEVICE_GRANT, device_code, client_id }),
    })
  )
  return { authorization: `Bearer ${access_token}` }
}
