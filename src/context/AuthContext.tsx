import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { Profile } from '../types/database'
import { hasAdminAccess } from '../types/database'

interface AuthState {
  session: Session | null
  profile: Profile | null
  isLoading: boolean
  isOfficer: boolean
}

const AuthContext = createContext<AuthState | undefined>(undefined)

async function fetchProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single()

  let profile = (data as Profile) ?? null

  if (error && error.code === 'PGRST116') {
    // Profile not yet created by trigger — retry once after a short delay
    await new Promise((r) => setTimeout(r, 500))
    const retry = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single()
    profile = (retry.data as Profile) ?? null
  }

  // First real login: a pre-created (pending) profile becomes accepted.
  // A deactivated profile stays pending — they never actually gained access.
  if (profile && profile.invite_pending && profile.is_active) {
    const acceptedAt = new Date().toISOString()
    await supabase
      .from('profiles')
      .update({ invite_pending: false, accepted_at: acceptedAt })
      .eq('id', userId)
    profile = { ...profile, invite_pending: false, accepted_at: acceptedAt }
  }

  return profile
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    // Hydrate session from existing token
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      if (session?.user) {
        fetchProfile(session.user.id).then((p) => {
          setProfile(p)
          setIsLoading(false)
        })
      } else {
        setIsLoading(false)
      }
    })

    // Listen for auth state changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      if (session?.user) {
        fetchProfile(session.user.id).then(setProfile)
      } else {
        setProfile(null)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  const isOfficer = profile ? hasAdminAccess(profile) : false

  return (
    <AuthContext.Provider value={{ session, profile, isLoading, isOfficer }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
