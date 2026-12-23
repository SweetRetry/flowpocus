import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url"
import { createRootRoute, HeadContent, Link, Scripts } from "@tanstack/react-router"
import { Button } from "@workspace/ui/components/button"
import { ThemeProvider } from "next-themes"
import type { ReactNode } from "react"
import appCss from "@/styles/app.css?url"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Flowpocus" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      {
        rel: "preload",
        href: geistLatin,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFound,
})

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="font-sans antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          enableColorScheme
        >
          {children}
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  )
}

function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <Button render={<Link to="/" />} nativeButton={false} variant="outline">
        Back to home
      </Button>
    </main>
  )
}
