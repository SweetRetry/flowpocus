import { useState } from "react"
import Markdown from "react-markdown"
import { cn } from "../../../lib/utils"

interface TextContentProps {
  content: string
  onContentChange?: (content: string) => void
  variant?: "node" | "focus"
}

const markdownComponents = {
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a
      href={href}
      className="relative z-10 text-primary underline hover:no-underline"
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  ),
}

type Mode = "viewing" | "editing" | "discarded"

const focusOnMount = (element: HTMLButtonElement | null) => element?.focus()

function focusAtEnd(editor: HTMLTextAreaElement | null) {
  editor?.focus()
  editor?.setSelectionRange(editor.value.length, editor.value.length)
}

export function TextContent({ content, onContentChange, variant = "node" }: TextContentProps) {
  const [mode, setMode] = useState<Mode>("viewing")
  const [draft, setDraft] = useState(content)

  const isFocus = variant === "focus"
  const padding = isFocus ? "p-6" : "p-3"

  if (mode === "editing") {
    return (
      <textarea
        ref={focusAtEnd}
        aria-label="Text content"
        className={cn(
          "nodrag nowheel h-full w-full resize-none bg-transparent text-foreground outline-none",
          isFocus && "bg-card",
          padding
        )}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setMode("viewing")
          onContentChange?.(draft)
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setMode("discarded")
        }}
      />
    )
  }

  return (
    <div className={cn("h-full w-full overflow-auto", isFocus && "bg-card")}>
      <div className="relative isolate min-h-full">
        <div className={cn("prose prose-sm dark:prose-invert max-w-none text-foreground", padding)}>
          <Markdown components={markdownComponents}>{content || "_Empty_"}</Markdown>
        </div>
        <button
          ref={mode === "discarded" ? focusOnMount : undefined}
          type="button"
          aria-label="Edit text"
          className="absolute inset-0 cursor-text rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => {
            setDraft(content)
            setMode("editing")
          }}
        />
      </div>
    </div>
  )
}
