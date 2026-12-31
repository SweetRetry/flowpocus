import {
  oauthDeviceAuthorizationClient,
  oauthProviderClient,
} from "@better-auth/oauth-provider/client"
import { redirect } from "@tanstack/react-router"
import { createAuthClient } from "better-auth/react"

export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001"

export const authClient = createAuthClient({
  baseURL: API_URL,
  plugins: [oauthProviderClient(), oauthDeviceAuthorizationClient()],
})

export async function requireUser(next: string) {
  const { data } = await authClient.getSession()
  if (!data) throw redirect({ to: "/sign-in", search: { next } })
  return data.user
}
