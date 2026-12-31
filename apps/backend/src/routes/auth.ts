import { Elysia } from "elysia"
import { auth } from "../auth"

const handle = ({ request }: { request: Request }) => auth.handler(request)

export const authRoutes = new Elysia()
  .all("/api/auth/*", handle, { parse: "none" })
  .get("/.well-known/*", handle)
