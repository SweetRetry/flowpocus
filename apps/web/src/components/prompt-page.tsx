import type { ReactNode } from "react"

interface PromptPageProps {
  title: string
  description?: ReactNode
  children?: ReactNode
}

export function PromptPage({ title, description, children }: PromptPageProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-16">
      <div className="w-full max-w-sm">
        <h1 className="text-balance text-xl font-semibold tracking-tight">{title}</h1>
        {description && (
          <div className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
            {description}
          </div>
        )}
        {children && <div className="mt-6">{children}</div>}
      </div>
    </main>
  )
}
