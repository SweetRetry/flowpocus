export const PUBLIC_URL =
  process.env.PUBLIC_URL ?? `http://localhost:${Number(process.env.PORT) || 3001}`

export const WEB_URL =
  process.env.WEB_URL ?? `http://localhost:${Number(process.env.WEB_PORT) || 3000}`

export const AGENT_RESOURCE = `${PUBLIC_URL}/mcp`

const DEVELOPMENT_SECRET = "flowpocus-development-secret-not-for-production"

export function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET
  if (secret) return secret
  if (process.env.NODE_ENV === "production") {
    throw new Error("Set BETTER_AUTH_SECRET in production")
  }
  return DEVELOPMENT_SECRET
}
