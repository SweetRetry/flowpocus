import { mcp } from "@better-auth/mcp"
import { oauthDeviceAuthorization } from "@better-auth/oauth-provider"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { jwt } from "better-auth/plugins"
import { db } from "../database"
import { AGENT_RESOURCE, authSecret, PUBLIC_URL, WEB_URL } from "./config"

export const auth = betterAuth({
  baseURL: PUBLIC_URL,
  secret: authSecret(),
  trustedOrigins: [WEB_URL],
  database: drizzleAdapter(db, { provider: "pg" }),
  emailAndPassword: { enabled: true },
  disabledPaths: ["/token"],
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: `${WEB_URL}/sign-in`,
      consentPage: `${WEB_URL}/consent`,
      resource: AGENT_RESOURCE,
      scopes: ["openid", "profile", "offline_access"],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
    }),
    oauthDeviceAuthorization({ verificationUri: `${WEB_URL}/device` }),
  ],
})
