import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '../api/client'
import { useAuth } from '../auth'
import { Button, Card, ErrorBanner, Field } from '../components/UI'
import BranchEntry from './BranchEntry'

export default function Login() {
  const { status, login } = useAuth()
  const navigate = useNavigate()
  const [branch, setBranch] = useState<{ id: number; code: string; name: string } | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (status === 'authenticated') navigate('/', { replace: true })
  }, [status, navigate])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await login(username, password)
    } catch (err) {
      const message = errorMessage(err)
      setError(message)
      // The gate refused because no branch is unlocked, so go back to the branch step.
      if (message.includes('branch')) setBranch(null)
    } finally {
      setPassword('')
      setBusy(false)
    }
  }

  if (!branch) {
    return <BranchEntry onUnlocked={setBranch} />
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <div className="login-brand">
          <span className="brand-mark">✚</span>
          <h1>Eureka</h1>
          <p>{branch.name}</p>
        </div>
        <Card title="Sign in">
          <ErrorBanner message={error} />
          <form onSubmit={submit} className="login-form">
            <Field label="Username">
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                aria-label="Username"
                autoFocus
                required
              />
            </Field>
            <Field label="Password">
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                aria-label="Password"
                required
              />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  )
}