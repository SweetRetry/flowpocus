import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@workspace/ui/components/button"
import { useActionState, useState } from "react"
import { PromptPage } from "@/components/prompt-page"
import { authClient } from "@/lib/auth"

interface SignInSearch {
  next?: string
}

export const Route = createFileRoute("/sign-in")({
  validateSearch: ({ next }: Record<string, unknown>): SignInSearch =>
    typeof next === "string" && /^\/(?![/\\])/.test(next) ? { next } : {},
  component: SignInPage,
})

const readField = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === "string" ? value : ""
}

function SignInPage() {
  const { next = "/canvas" } = Route.useSearch()
  const [isNew, setIsNew] = useState(false)
  const [error, submit, isSubmitting] = useActionState(
    async (_: string | undefined, form: FormData) => {
      const email = readField(form, "email")
      const password = readField(form, "password")
      const result = isNew
        ? await authClient.signUp.email({ name: readField(form, "name"), email, password })
        : await authClient.signIn.email({ email, password })
      if (result.error) return result.error.message ?? "Could not sign in. Try again."
      if (!new URLSearchParams(window.location.search).has("sig")) window.location.assign(next)
      return undefined
    },
    undefined
  )

  return (
    <PromptPage
      title={isNew ? "Create your account" : "Sign in to Flowpocus"}
      description="Your account is who agents act for, and who approves what they delete."
    >
      <form action={submit} className="grid gap-4">
        {isNew && <Field label="Name" name="name" autoComplete="name" />}
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field
          label="Password"
          name="password"
          type="password"
          minLength={8}
          autoComplete={isNew ? "new-password" : "current-password"}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isNew ? "Create account" : "Sign in"}
        </Button>
      </form>
      <Button variant="link" className="mt-4 px-0" onClick={() => setIsNew(!isNew)}>
        {isNew ? "I already have an account" : "Create an account"}
      </Button>
    </PromptPage>
  )
}

interface FieldProps {
  label: string
  name: string
  type?: string
  minLength?: number
  autoComplete: string
}

function Field({ label, name, type = "text", minLength, autoComplete }: FieldProps) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <input
        name={name}
        type={type}
        minLength={minLength}
        autoComplete={autoComplete}
        required
        className="h-9 rounded-lg border border-input bg-transparent px-3 text-sm font-normal outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
    </label>
  )
}
