import { useEffect, useState } from 'react'
import { fetchDriveSources, type DriveFileSource, type SavedDriveLink } from '../lib/drive'

/**
 * Whose Google Drive each saved document link comes from, looked up in one
 * request. Returns a map keyed "<source>:<id>"; missing/null = unknown (not a
 * Drive file, or not shared with the portal). Failures are silent.
 */
export function useDriveSources(items: SavedDriveLink[]): Record<string, DriveFileSource | null> {
  const [sources, setSources] = useState<Record<string, DriveFileSource | null>>({})
  const key = items.map((i) => `${i.source}:${i.id}`).sort().join(',')

  useEffect(() => {
    if (!key) return
    let cancelled = false
    const list = key.split(',').map((k) => {
      const [source, id] = k.split(':')
      return { source, id } as SavedDriveLink
    })
    fetchDriveSources(list)
      .then((r) => !cancelled && setSources(r))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [key])

  return sources
}

export const driveSourceKey = (source: SavedDriveLink['source'], id: string) => `${source}:${id}`
