import { z } from "zod"

const claimsSchema = z.object({
  sub: z.string().min(1),
  name: z.string().optional(),
  email: z.string().optional(),
})

export interface AuthenticatedUser {
  id: string
  name?: string
  email?: string
}

function readMockClaims(token: string) {
  const [prefix, payload, signature, ...rest] = token.split(".")
  if (prefix !== "mock" || !payload || !signature || rest.length > 0) return null
  try {
    return claimsSchema.safeParse(JSON.parse(Buffer.from(payload, "base64").toString())).data
  } catch {
    return null
  }
}

/**
 * Only development mock tokens (`mock.<base64 claims>.<anything>`) exist today, and nothing signs
 * them. A real provider is a second branch here that verifies the signature before reading claims.
 */
export function authenticate(token: string): AuthenticatedUser {
  if (process.env.NODE_ENV === "production") {
    throw new Error("No production token verifier is configured")
  }
  const claims = readMockClaims(token)
  if (!claims) throw new Error("Expected a development mock token")
  return { id: claims.sub, name: claims.name, email: claims.email }
}
