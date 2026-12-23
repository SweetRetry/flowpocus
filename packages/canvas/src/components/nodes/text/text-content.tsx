import { memo, useCallback, useState } from "react"
import Markdown from "react-markdown"
import { cn } from "../../../lib/utils"

interface TextContentProps {
  content: string
  onContentChange?: (content: string) => void
  scrollable?: boolean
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

const focusOnMount = (element: HTMLButtonElement | null) => element?.focus({ preventScroll: true })

function scrollInsteadOfPanning(event: React.WheelEvent<HTMLElement>) {
  const { scrollHeight, clientHeight } = event.currentTarget
  const isPinch = event.ctrlKey
  if (!isPinch && scrollHeight > clientHeight) event.stopPropagation()
}

interface TextEditorProps {
  content: string
  className: string
  onCommit?: (content: string) => void
  onClose: (mode: Mode) => void
}

function TextEditor({ content, className, onCommit, onClose }: TextEditorProps) {
  const focusThenCommitOnUnmount = useCallback(
    (editor: HTMLTextAreaElement) => {
      editor.focus({ preventScroll: true })
      editor.setSelectionRange(editor.value.length, editor.value.length)
      return () => {
        if (editor.value !== editor.defaultValue) onCommit?.(editor.value)
      }
    },
    [onCommit]
  )

  return (
    <textarea
      ref={focusThenCommitOnUnmount}
      aria-label="Text content"
      className={cn(
        "nodrag nowheel h-full w-full resize-none bg-transparent text-foreground outline-none",
        className
      )}
      defaultValue={content}
      onBlur={() => onClose("viewing")}
      onKeyDown={({ key, currentTarget: editor }) => {
        if (key !== "Escape") return
        editor.value = editor.defaultValue
        onClose("discarded")
      }}
    />
  )
}

export const TextContent = memo(function TextContent({
  content,
  onContentChange,
  scrollable = false,
  variant = "node",
}: TextContentProps) {
  const [mode, setMode] = useState<Mode>("viewing")

  const isFocus = variant === "focus"
  const padding = isFocus ? "p-6" : "p-3"

  if (mode === "editing") {
    return (
      <TextEditor
        content={content}
        className={cn(isFocus && "bg-card", padding)}
        onCommit={onContentChange}
        onClose={setMode}
      />
    )
  }

  return (
    <div
      className={cn(
        "h-full w-full",
        isFocus && "bg-card",
        isFocus || scrollable ? "overflow-auto" : "overflow-hidden"
      )}
      onWheelCapture={scrollable ? scrollInsteadOfPanning : undefined}
    >
      <div className="relative isolate min-h-full">
        <div className={cn("prose prose-sm dark:prose-invert max-w-none text-foreground", padding)}>
          <Markdown components={markdownComponents}>{content || "_Empty_"}</Markdown>
        </div>
        <button
          ref={mode === "discarded" ? focusOnMount : undefined}
          type="button"
          aria-label="Edit text"
          className="absolute inset-0 cursor-text rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => setMode("editing")}
        />
      </div>
    </div>
  )
})
