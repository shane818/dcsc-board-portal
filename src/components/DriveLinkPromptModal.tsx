import { useState } from 'react'
import DriveLinkInput from './DriveLinkInput'
import { driveLinkError } from '../lib/driveLinks'

/** Modal asking for a Google Drive link (see useDriveLinkPrompt). */
export default function DriveLinkPromptModal({
  title,
  message,
  onDone,
}: {
  title: string
  message: string
  onDone: (value: string | null) => void
}) {
  const [link, setLink] = useState('')
  const error = driveLinkError(link)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => onDone(null)}>
      <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 whitespace-pre-line text-sm text-gray-600">{message}</p>
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!error) onDone(link.trim())
          }}
        >
          <DriveLinkInput id="prompt-drive-link" value={link} onChange={setLink} autoFocus />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => onDone(null)}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!!error}
              className="rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark disabled:opacity-50"
            >
              Use this link
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
