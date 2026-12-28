import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, errorMessage } from '../api/client'
import { listBranches, switchBranch, type Branch, type BranchList } from '../api/branches'
import { useAuth } from '../auth'
import { Button, ErrorBanner, Field, Modal } from './UI'

export default function BranchSwitcher() {
  const { user } = useAuth()
  const [data, setData] = useState<BranchList | null>(null)
  const [current, setCurrent] = useState<Branch | null>(null)
  const [pending, setPending] = useState<Branch | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!user) return
    let active = true
    listBranches()
      .then((result) => {
        if (!active) return
        setData(result)
        setCurrent(result.items.find((b) => b.id === result.current_branch_id) ?? result.items[0] ?? null)
      })
      .catch((err) => {
        if (active) setError(errorMessage(err))
      })
    return () => { active = false }
  }, [user])

  if (!data) return null

  // Only owners with more than one branch get a choice. Everyone else sees the name.
  if (!data.can_switch) {
    return current ? <span className="muted">{current.name}</span> : null
  }

  const choose = (branch: Branch) => {
    if (current && branch.id === current.id) return
    setPending(branch)
    setPassword('')
    setError('')
  }

  const cancel = () => {
    setPending(null)
    setPassword('')
    setError('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!pending) return
    setBusy(true)
    setError('')
    try {
      await switchBranch(pending.code, password)
      // The session now belongs to the new branch. Reload so every screen re-reads data.
      window.location.reload()
    } catch (err) {
      setPassword('')
      setError(
        err instanceof ApiError && err.status === 401
          ? 'That password is not correct for this branch.'
          : errorMessage(err),
      )
      setBusy(false)
    }
  }

  return (
    <div className="branch-switcher">
      <label htmlFor="branch-select" className="muted">Branch</label>
      <select
        id="branch-select"
        value={pending?.id ?? current?.id ?? ''}
        onChange={(event) => {
          const next = data.items.find((b) => String(b.id) === event.target.value)
          if (next) choose(next)
        }}
        disabled={busy}
      >
        {data.items.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}{branch.status === 'draft' ? ' (draft)' : ''}
          </option>
        ))}
      </select>

      {pending && (
        <Modal title={`Switch to ${pending.name}`} onClose={cancel}>
          <form className="login-form" onSubmit={submit}>
            <ErrorBanner message={error} />
            <Field label={`Password for ${pending.name}`}>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="off"
                autoFocus
                required
              />
            </Field>
            <div className="modal-actions">
              <Button type="button" variant="ghost" onClick={cancel}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Switching…' : 'Switch'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}