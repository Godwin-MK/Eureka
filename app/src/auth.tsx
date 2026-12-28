import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { clearSession, getSession, loginRequest, logoutRequest, type UserOut } from './api/client'

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous'

type AuthValue = {
  user: UserOut | null
  status: AuthStatus
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<boolean>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserOut | null>(null)
  const [status, setStatus] = useState<AuthStatus>('loading')

  useEffect(() => {
    let active = true
    getSession({ skipAuthRedirect: true })
      .then((session) => {
        if (!active) return
        setUser(session.user)
        setStatus('authenticated')
      })
      .catch(() => {
        if (!active) return
        setUser(null)
        setStatus('anonymous')
      })
    return () => { active = false }
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const session = await loginRequest(username, password)
    setUser(session.user)
    setStatus('authenticated')
  }, [])

  const logout = useCallback(async (): Promise<boolean> => {
    let revoked = false
    try {
      await logoutRequest()
      revoked = true
    } catch {
      /* still clear the local state below */
    }
    clearSession()
    setUser(null)
    setStatus('anonymous')
    return revoked
  }, [])

  return (
    <AuthContext.Provider value={{ user, status, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}