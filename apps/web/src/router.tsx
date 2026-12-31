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

type PlainSearch = Record<string, string | string[]>

function parsePlainSearch(search: string): PlainSearch {
  const query = new URLSearchParams(search)
  return Object.fromEntries(
    Array.from(new Set(query.keys()), (key) => {
      const values = query.getAll(key)
      return [key, values.length > 1 ? values : values.join()]
    })
  )
}

function stringifyPlainSearch(search: PlainSearch): string {
  const query = new URLSearchParams(
    Object.entries(search).flatMap(([key, value]) => [value].flat().map((item) => [key, item]))
  ).toString()
  return query && `?${query}`
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
