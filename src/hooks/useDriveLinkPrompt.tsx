import { useCallback, useState, type ReactNode } from 'react'
import DriveLinkPromptModal from '../components/DriveLinkPromptModal'

interface PromptRequest {
  title: string
  message: string
  resolve: (value: string | null) => void
}

/**
 * Promise-based replacement for window.prompt() when we need a Google Drive
 * link: `const link = await ask('Title', 'Explanation')` resolves to the link,
 * or null if cancelled. Render `element` somewhere in the component.
 */
export function useDriveLinkPrompt(): { ask: (title: string, message: string) => Promise<string | null>; element: ReactNode } {
  const [request, setRequest] = useState<PromptRequest | null>(null)

  const ask = useCallback(
    (title: string, message: string) => new Promise<string | null>((resolve) => setRequest({ title, message, resolve })),
    []
  )

  const element = request ? (
    <DriveLinkPromptModal
      title={request.title}
      message={request.message}
      onDone={(value) => {
        request.resolve(value)
        setRequest(null)
      }}
    />
  ) : null

  return { ask, element }
}
