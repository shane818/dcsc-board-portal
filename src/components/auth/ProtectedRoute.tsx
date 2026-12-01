import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { signOut } from '../../lib/auth'

export default function ProtectedRoute() {
  const { session, profile, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-navy border-t-transparent" />
      </div>
    )
  }

  if (!session) {
    return <Navigate to="/login" replace />
  }

  // Deactivated members keep their Google login but lose portal access.
  if (profile && !profile.is_active) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-gray-900">Your portal access has been deactivated</h1>
          <p className="mt-2 text-sm text-gray-500">
            If you think this is a mistake, contact your board chair.
          </p>
          <button
            onClick={() => signOut()}
            className="mt-6 rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark"
          >
            Sign out
          </button>
        </div>
      </div>
    )
  }

  return <Outlet />
}
