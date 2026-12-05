import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useCommitteeGuests } from '../../hooks/useCommitteeGuests'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const INPUT =
  'rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy'

/**
 * A committee's regular guests: people without a portal account who attend its
 * meetings. They're added to the committee's calendar invites and listed as
 * expected guests on its meetings' attendance.
 */
export default function CommitteeGuestsSection({ committeeId }: { committeeId: string }) {
  const { data: guests, isLoading, refetch } = useCommitteeGuests(committeeId)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [title, setTitle] = useState('')
  const [org, setOrg] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function reset() {
    setName('')
    setEmail('')
    setTitle('')
    setOrg('')
    setAdding(false)
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Add the guest’s name.')
    if (!EMAIL_RE.test(email.trim())) return setError('Add a valid email so they get the committee’s invites.')
    setSaving(true)
    const { error: err } = await supabase.from('committee_guests').insert({
      committee_id: committeeId,
      name: name.trim(),
      email: email.trim(),
      title: title.trim() || null,
      organization: org.trim() || null,
    })
    if (err) setError(err.code === '23505' ? 'That email is already a regular guest of this committee.' : err.message)
    else {
      reset()
      refetch()
    }
    setSaving(false)
  }

  async function handleEmailChange(id: string, current: string | null, next: string) {
    const v = next.trim()
    if (v === (current ?? '')) return
    if (v && !EMAIL_RE.test(v)) return setError('That email address doesn’t look right.')
    setError(null)
    const { error: err } = await supabase.from('committee_guests').update({ email: v || null }).eq('id', id)
    if (err) setError(err.code === '23505' ? 'That email is already a regular guest of this committee.' : err.message)
    refetch()
  }

  async function handleRemove(id: string, guestName: string) {
    if (!window.confirm(`Remove ${guestName} as a regular guest? Past attendance records are kept.`)) return
    const { error: err } = await supabase.from('committee_guests').delete().eq('id', id)
    if (err) setError(err.message)
    else refetch()
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-xs font-medium uppercase text-gray-500">Regular guests</h4>
          <p className="text-xs text-gray-400">
            Not portal members, but attend this committee’s meetings. They’re added to its calendar invites.
          </p>
        </div>
        <button onClick={() => (adding ? reset() : setAdding(true))} className="shrink-0 text-xs font-medium text-navy hover:text-navy-dark">
          {adding ? 'Cancel' : '+ Add Guest'}
        </button>
      </div>

      {error && <div className="text-xs text-red-600">{error}</div>}

      {adding && (
        <form onSubmit={handleAdd} className="grid gap-2 sm:grid-cols-2">
          <input aria-label="Guest name" placeholder="Name *" value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
          <input
            aria-label="Guest email"
            type="email"
            placeholder="Email *"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT}
          />
          <input aria-label="Guest title" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} className={INPUT} />
          <input
            aria-label="Guest organization"
            placeholder="Organization (optional)"
            value={org}
            onChange={(e) => setOrg(e.target.value)}
            className={INPUT}
          />
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-navy px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-dark disabled:opacity-50"
            >
              {saving ? 'Adding…' : 'Add regular guest'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="text-xs text-gray-400">Loading guests…</p>
      ) : guests.length === 0 ? (
        <p className="text-xs text-gray-400">No regular guests.</p>
      ) : (
        <div className="space-y-1">
          {guests.map((g) => (
            <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <div className="min-w-0">
                <span className="text-sm text-gray-900">{g.name}</span>
                {(g.title || g.organization) && (
                  <span className="ml-2 text-xs text-gray-400">{[g.title, g.organization].filter(Boolean).join(', ')}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  aria-label={`Email for ${g.name}`}
                  type="email"
                  defaultValue={g.email ?? ''}
                  placeholder="Email"
                  onBlur={(e) => handleEmailChange(g.id, g.email, e.target.value)}
                  className="w-56 rounded border border-gray-200 px-2 py-0.5 text-xs"
                />
                <button onClick={() => handleRemove(g.id, g.name)} className="text-xs text-red-500 hover:text-red-700">
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
