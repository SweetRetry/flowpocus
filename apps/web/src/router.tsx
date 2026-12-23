import { createRouter } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    parseSearch: parsePlainSearch,
    stringifySearch: stringifyPlainSearch,
  })
}

function parsePlainSearch(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search))
}

function stringifyPlainSearch(search: Record<string, string>): string {
  const query = new URLSearchParams(search).toString()
  return query && `?${query}`
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
