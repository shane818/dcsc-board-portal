import { useCallback, useEffect, useRef, useState } from 'react'

interface Options {
  /** True once the value has been loaded, so the loaded value becomes the saved baseline. */
  ready: boolean
  /** Only autosave when the person may edit. */
  enabled: boolean
  /** Persists the value; throw to report a failure. */
  save: (value: string) => Promise<void>
  /** Quiet period after the last change before saving. */
  delay?: number
}

/**
 * Saves a text value a moment after the person stops typing, again when they
 * leave the page in the app, and warns before the tab is closed with unsaved
 * changes.
 */
export function useAutosave(value: string, { ready, enabled, save, delay = 1500 }: Options) {
  const [saved, setSaved] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [error, setError] = useState<string | null>(null)

  // The loaded value is the baseline (set during render, like the page's other initializers)
  if (ready && saved === null) setSaved(value)

  const valueRef = useRef(value)
  const savedRef = useRef(saved)
  const saveRef = useRef(save)
  const enabledRef = useRef(enabled)
  const chain = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    valueRef.current = value
    savedRef.current = saved
    saveRef.current = save
    enabledRef.current = enabled
  })

  const flush = useCallback(() => {
    // Saves run one after another so an older save never lands last
    chain.current = chain.current.then(async () => {
      const v = valueRef.current
      if (!enabledRef.current || savedRef.current === null || v === savedRef.current) return
      setSaving(true)
      try {
        await saveRef.current(v)
        savedRef.current = v
        setSaved(v)
        setSavedAt(new Date())
        setError(null)
      } catch (err) {
        setError((err as Error).message || 'Could not save')
      } finally {
        setSaving(false)
      }
    })
    return chain.current
  }, [])

  const dirty = enabled && saved !== null && value !== saved

  // Save shortly after typing stops
  useEffect(() => {
    if (!dirty) return
    const t = window.setTimeout(flush, delay)
    return () => window.clearTimeout(t)
  }, [value, dirty, delay, flush])

  // Leaving the page inside the app: save what's there
  useEffect(() => () => void flush(), [flush])

  // Closing or reloading the tab with unsaved changes: ask first
  useEffect(() => {
    if (!dirty && !saving) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, saving])

  return { dirty, saving, savedAt, error, flush }
}

/** "Saving…", "Unsaved changes", "Saved 3:42 PM" — for a small status line. */
export function autosaveLabel(
  s: { dirty: boolean; saving: boolean; savedAt: Date | null; error: string | null },
  fallbackSavedAt?: string | null
): string {
  if (s.error) return `Not saved: ${s.error}`
  if (s.saving) return 'Saving…'
  if (s.dirty) return 'Unsaved changes'
  const at = s.savedAt ?? (fallbackSavedAt ? new Date(fallbackSavedAt) : null)
  if (!at) return ''
  return `Saved ${at.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
}
