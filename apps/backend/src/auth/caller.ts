import { requireMcpAuth } from "@better-auth/mcp"
import { z } from "zod"
import { auth } from "./auth"
import { AGENT_RESOURCE, WEB_URL } from "./config"

export type Credentials = Record<string, string>

interface Identity {
  userId: string
  credentials: Credentials
}

export type Person = Identity & { kind: "person" }
export type Agent = Identity & { kind: "agent"; clientId: string }
export type Caller = Person | Agent

const agentClaimsSchema = z.object({ sub: z.string(), azp: z.string() })

export function credentialsOf(headers: Headers): Credentials {
  return Object.fromEntries(
    ["authorization", "cookie", "origin"].flatMap((name) => {
      const value = headers.get(name)
      return value ? [[name, value]] : []
    })
  )
}

export async function findPerson(headers: Headers): Promise<Person | null> {
  const origin = headers.get("origin")
  if (headers.has("authorization") || (origin && origin !== WEB_URL)) return null
  const session = await auth.api.getSession({ headers })
  return session && { kind: "person", userId: session.user.id, credentials: credentialsOf(headers) }
}

export async function identifyAgent({ url, headers }: Request): Promise<Agent | Response> {
  let agent: Agent | undefined
  const response = await requireMcpAuth(
    auth,
    (_, claims) => {
      const { sub, azp } = agentClaimsSchema.parse(claims)
      agent = { kind: "agent", userId: sub, clientId: azp, credentials: credentialsOf(headers) }
      return new Response()
    },
    { resource: AGENT_RESOURCE }
  )(new Request(url, { method: "POST", headers }))
  return agent ?? response
}

export async function identify(request: Request): Promise<Caller | Response> {
  return (await findPerson(request.headers)) ?? identifyAgent(request)
}
