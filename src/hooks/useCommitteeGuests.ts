import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { CommitteeGuest } from '../types/database'

/** A committee's regular guests (people without a portal account who attend its meetings). */
export function useCommitteeGuests(committeeId: string | null) {
  const [data, setData] = useState<CommitteeGuest[]>([])
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refetchCount, setRefetchCount] = useState(0)

  useEffect(() => {
    if (!committeeId) return
    let cancelled = false
    supabase
      .from('committee_guests')
      .select('*')
      .eq('committee_id', committeeId)
      .order('name')
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setError(error.message)
        else setData((data as CommitteeGuest[]) ?? [])
        setLoadedFor(committeeId)
      })
    return () => {
      cancelled = true
    }
  }, [committeeId, refetchCount])

  // No committee (a full-board meeting): no regular guests
  return {
    data: committeeId ? data : [],
    isLoading: !!committeeId && loadedFor !== committeeId,
    error,
    refetch: () => setRefetchCount((c) => c + 1),
  }
}
