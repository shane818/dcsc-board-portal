import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { org } from '../../config/org'

/** Supabase puts OAuth/sign-up failures in the query string or the hash. */
function readAuthError(): string | null {
  const params = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return params.get('error_description') ?? hash.get('error_description') ?? params.get('error') ?? hash.get('error')
}

export default function AuthCallback() {
  const { session, isLoading } = useAuth()
  const navigate = useNavigate()
  const [timedOut, setTimedOut] = useState(false)
  const [authError] = useState(readAuthError)

  useEffect(() => {
    if (!isLoading && session) {
      navigate('/', { replace: true })
    }
  }, [session, isLoading, navigate])

  // Redirect to login after 10 seconds if auth doesn't complete
  useEffect(() => {
    const timeout = setTimeout(() => {
      if (!session) {
        setTimedOut(true)
      }
    }, 10000)
    return () => clearTimeout(timeout)
  }, [session])

  if (authError) {
    // The invite-only check in handle_new_user() surfaces as a database error
    // while saving the new user.
    const notOnRoster = /database error|roster/i.test(authError)
    return (
      <div className="flex h-screen items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-gray-900">
            {notOnRoster ? "This account isn't on the board roster" : 'Sign-in failed'}
          </h1>
          <p className="mt-2 text-sm text-gray-500">
            {notOnRoster
              ? `Only invited ${org.shortName} board members and staff can sign in. If you were invited, use the same email address the invitation was sent to, or ask your board chair to invite this address.`
              : authError}
          </p>
          <button
            onClick={() => navigate('/login', { replace: true })}
            className="mt-6 rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark"
          >
            Back to login
          </button>
        </div>
      </div>
    )
  }

  if (timedOut) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <p className="text-sm text-red-500">Sign-in failed or timed out.</p>
          <button
            onClick={() => navigate('/login', { replace: true })}
            className="mt-4 rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark"
          >
            Back to login
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen items-center justify-center">
      <div className="text-center">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-navy border-t-transparent" />
        <p className="mt-4 text-sm text-gray-500">Completing sign-in...</p>
      </div>
    </div>
  )
}
