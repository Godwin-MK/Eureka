import { useState, type FormEvent } from 'react'
import { errorMessage, post } from '../api/client'
import { Button, Card, ErrorBanner, Field } from '../components/UI'

type Props = { onUnlocked: (branch: { id: number; code: string; name: string }) => void }

export default function BranchEntry({ onUnlocked }: Props) {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await post<{ branch: { id: number; code: string; name: string } }>(
        '/branches/unlock',
        { code: code.trim(), password },
        { skipAuthRedirect: true },
      )
      setPassword('')
      onUnlocked(result.branch)
    } catch (err) {
      setPassword('')
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <div className="login-brand">
          <span className="brand-mark">✚</span>
          <h1>Eureka</h1>
          <p>Enter your branch</p>
        </div>
        <Card title="Branch access">
          <ErrorBanner message={error} />
          <form onSubmit={submit} className="login-form">
            <Field label="Branch code">
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                aria-label="Branch code"
                autoFocus
                required
              />
            </Field>
            <Field label="Branch password">
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="off"
                aria-label="Branch password"
                required
              />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Checking…' : 'Continue'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  )
}