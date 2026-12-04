import { useState, type FormEvent } from 'react'
import { signInWithGoogle, sendEmailCode, verifyEmailCode } from '../../lib/auth'
import { useAuth } from '../../context/AuthContext'
import { Navigate } from 'react-router-dom'
import { org } from '../../config/org'

export default function LoginPage() {
  const { session, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-surface">
        <div className="text-gray-400">Loading...</div>
      </div>
    )
  }

  if (session) {
    return <Navigate to="/" replace />
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      {/* Branded header, on the same background as the rest of the page */}
      <div className="px-6 pt-16 pb-2 text-center">
        <div className="mx-auto max-w-sm">
          <div className="mb-4">
            <img
              src={org.logoPath}
              alt={org.name}
              className={
                org.logoOnLight
                  ? 'logo-backing mx-auto h-20 w-auto object-contain'
                  : 'mx-auto h-24 w-24 object-contain drop-shadow-lg'
              }
            />
          </div>
          <h1 className="text-3xl font-bold text-gray-900">{org.shortName} Board Portal</h1>
          <p className="mt-2 text-sm text-gray-500">
            {org.tagline}
          </p>
          <p className="mt-1 text-xs text-gray-400">
            For board members and staff · Est. {org.founded}
          </p>
        </div>
      </div>

      {/* Sign-in card */}
      <div className="flex flex-1 items-start justify-center px-6 pt-10 pb-16">
        <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-lg">
          <div className="mb-6 text-center">
            <p className="text-sm font-medium text-gray-700">Sign in to continue</p>
            <p className="mt-1 text-xs text-gray-400">
              Use the email address your {org.shortName} invitation was sent to
            </p>
          </div>

          <button
            onClick={signInWithGoogle}
            className="flex w-full items-center justify-center gap-3 rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-navy focus:ring-offset-2"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            Sign in with Google
          </button>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-gray-200" />
            <span className="text-xs text-gray-400">or</span>
            <div className="h-px flex-1 bg-gray-200" />
          </div>

          <EmailCodeSignIn />

          <p className="mt-6 text-center text-xs text-gray-400">
            Access is restricted to authorized board members and staff.
            <br />Contact your board chair if you need access.
          </p>
        </div>
      </div>
    </div>
  )
}

/** Turns Supabase auth errors into something a board member can act on. */
function friendlyAuthError(err: unknown): string {
  const e = err as { message?: string; code?: string; status?: number }
  const msg = e.message ?? ''
  if (e.code === 'otp_disabled' || /signups? not allowed/i.test(msg)) {
    return "We couldn't send a code to that address. Use the email your invitation was sent to, or ask your board chair to invite this address."
  }
  if (e.status === 429 || /rate limit|too many|seconds/i.test(msg)) {
    return 'Too many attempts. Please wait a minute and try again.'
  }
  if (e.code === 'otp_expired' || /expired|invalid/i.test(msg)) {
    return 'That code is incorrect or has expired. Check the latest email, or send a new code.'
  }
  return msg || 'Something went wrong. Please try again.'
}

function EmailCodeSignIn() {
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSend(e: FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    setBusy(true)
    setError(null)
    try {
      await sendEmailCode(email)
      setStep('code')
    } catch (err) {
      setError(friendlyAuthError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault()
    if (!code.trim()) return
    setBusy(true)
    setError(null)
    try {
      // On success AuthContext picks up the session and LoginPage redirects.
      await verifyEmailCode(email, code)
    } catch (err) {
      setError(friendlyAuthError(err))
      setBusy(false)
    }
  }

  const inputClass =
    'w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy'
  const buttonClass =
    'w-full rounded-lg bg-navy px-4 py-2.5 text-sm font-medium text-white hover:bg-navy-dark disabled:opacity-50'

  return (
    <div>
      {step === 'email' ? (
        <form onSubmit={handleSend} className="space-y-3">
          <label className="block text-xs font-medium text-gray-600" htmlFor="login-email">
            No Google account? Get a sign-in code by email
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={inputClass}
          />
          <button type="submit" disabled={busy} className={buttonClass}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerify} className="space-y-3">
          <p className="text-xs text-gray-600">
            We sent a code to <span className="font-medium text-gray-900">{email}</span>. It may take a minute to arrive — check spam too.
          </p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Code from the email"
            className={`${inputClass} text-center text-lg tracking-[0.4em]`}
            autoFocus
          />
          <button type="submit" disabled={busy} className={buttonClass}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <div className="flex justify-between text-xs">
            <button type="button" onClick={() => { setStep('email'); setCode(''); setError(null) }} className="text-gray-500 hover:text-gray-700">
              Use a different email
            </button>
            <button type="button" disabled={busy} onClick={(e) => handleSend(e as unknown as FormEvent)} className="text-navy hover:underline disabled:opacity-50">
              Send a new code
            </button>
          </div>
        </form>
      )}
      {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
    </div>
  )
}
