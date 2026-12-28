import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { errorMessage } from '../api/client'
import {
  createBranch,
  listBranches,
  setBranchPassword,
  updateBranch,
  type Branch,
  type BranchDetails,
  type BranchList,
} from '../api/branches'
import { useAuth } from '../auth'
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading } from '../components/UI'

const MIN_PASSWORD = 8
const MAX_PASSWORD = 128
const EMPTY_DETAILS: BranchDetails = { code: '', name: '', address: '', phone: '', email: '' }

type Editing =
  | { mode: 'new' }
  | { mode: 'details'; branch: Branch }
  | { mode: 'password'; branch: Branch }

function detailsFrom(branch: Branch): BranchDetails {
  return {
    code: branch.code,
    name: branch.name,
    address: branch.address,
    phone: branch.phone,
    email: branch.email,
  }
}

function editorTitle(editing: Editing): string {
  if (editing.mode === 'new') return 'New branch'
  if (editing.mode === 'details') return `Edit ${editing.branch.name}`
  return `Set password for ${editing.branch.name}`
}

function DetailsForm({ initial, busy, onSave, onCancel }: {
  initial: BranchDetails
  busy: boolean
  onSave: (details: BranchDetails) => void
  onCancel: () => void
}) {
  const [form, setForm] = useState<BranchDetails>(initial)

  const update = (key: keyof BranchDetails) => (event: ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSave({
      code: form.code.trim(),
      name: form.name.trim(),
      address: (form.address ?? '').trim(),
      phone: (form.phone ?? '').trim(),
      email: (form.email ?? '').trim(),
    })
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Branch code" hint="A short code, such as MAIN or KIL-2. Staff type it to find their branch.">
          <input value={form.code} onChange={update('code')} maxLength={32} required />
        </Field>
        <Field label="Branch name">
          <input value={form.name} onChange={update('name')} maxLength={160} required />
        </Field>
        <Field label="Address">
          <input value={form.address ?? ''} onChange={update('address')} maxLength={2000} />
        </Field>
        <Field label="Phone">
          <input value={form.phone ?? ''} onChange={update('phone')} maxLength={40} />
        </Field>
        <Field label="Email">
          <input type="email" value={form.email ?? ''} onChange={update('email')} maxLength={120} />
        </Field>
      </div>
      <div className="card-actions">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save and continue'}
        </Button>
      </div>
    </form>
  )
}

function PasswordForm({ busy, onSave, onCancel }: {
  busy: boolean
  onSave: (password: string) => void
  onCancel: () => void
}) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [problem, setProblem] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
      setProblem(`Use ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`)
      return
    }
    if (password !== confirm) {
      setProblem('The two passwords do not match.')
      return
    }
    setProblem('')
    onSave(password)
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <ErrorBanner message={problem} />
      <Field label="Branch password" hint="Staff enter this before they sign in. Share it only with that branch.">
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          required
        />
      </Field>
      <Field label="Confirm password">
        <input
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          autoComplete="new-password"
          required
        />
      </Field>
      <div className="card-actions">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Set password'}
        </Button>
      </div>
    </form>
  )
}

export default function BranchSetup() {
  const { user } = useAuth()
  const [data, setData] = useState<BranchList | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await listBranches())
      setError('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    if (user?.role === 'admin') void load()
  }, [user, load])

  if (user?.role !== 'admin') {
    return (
      <div className="page">
        <div className="page-heading">
          <div><h1>Branches</h1></div>
        </div>
        <Empty text="Only the owner can set up branches." />
      </div>
    )
  }

  // A new branch is saved as a draft, then its password activates it.
  // An existing draft's details are saved, then its password is requested.
  // An active branch's details are saved and the list is shown again.
  const saveDetails = async (details: BranchDetails, existing: Branch | null) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (existing) {
        const updated = await updateBranch(existing.id, details)
        if (updated.has_password) {
          setEditing(null)
          setNotice(`${updated.name} saved.`)
        } else {
          setEditing({ mode: 'password', branch: updated })
        }
      } else {
        const created = await createBranch(details)
        setEditing({ mode: 'password', branch: created })
        setNotice(`${created.name} saved as a draft. Set its password to activate it.`)
      }
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const savePassword = async (branch: Branch, password: string) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await setBranchPassword(branch.id, password)
      setEditing(null)
      setNotice(`${saved.name} is active.`)
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Branches</h1>
          <p className="muted">
            {data?.multi_branch
              ? 'This owner runs more than one branch.'
              : 'Add a second branch to run more than one site.'}
          </p>
        </div>
        {!editing && (
          <Button
            variant="primary"
            onClick={() => {
              setNotice('')
              setEditing({ mode: 'new' })
            }}
          >
            + Add branch
          </Button>
        )}
      </div>

      <ErrorBanner message={error} />
      {notice && <div className="notice-banner" role="status">{notice}</div>}

      {editing && (
        <Card title={editorTitle(editing)}>
          {editing.mode === 'password' ? (
            <PasswordForm
              busy={busy}
              onSave={(password) => void savePassword(editing.branch, password)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <DetailsForm
              initial={editing.mode === 'details' ? detailsFrom(editing.branch) : EMPTY_DETAILS}
              busy={busy}
              onSave={(details) =>
                void saveDetails(details, editing.mode === 'details' ? editing.branch : null)
              }
              onCancel={() => setEditing(null)}
            />
          )}
        </Card>
      )}

      <Card title="Branches" subtitle={data ? `${data.items.length} on this account` : undefined}>
        {!data && !error && <Loading />}
        {data && data.items.length === 0 && <Empty text="No branches yet. Add your first branch." />}
        {data && data.items.length > 0 && (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Address</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((branch) => (
                  <tr key={branch.id}>
                    <td>{branch.code}</td>
                    <td>{branch.name}</td>
                    <td>
                      {branch.status === 'active'
                        ? <Badge tone="good">Active</Badge>
                        : <Badge tone="warn">Draft</Badge>}
                    </td>
                    <td>{branch.address}</td>
                    <td>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          setNotice('')
                          setEditing({ mode: 'details', branch })
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          setNotice('')
                          setEditing({ mode: 'password', branch })
                        }}
                      >
                        {branch.has_password ? 'Change password' : 'Set password'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}