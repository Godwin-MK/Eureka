import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { errorMessage, get, type Page, type Row } from '../api/client'

export function formatMoney(value: number | string, currency = 'KES', locale = 'en-KE'): string {
  const n = typeof value === 'string' ? Number(value) : value
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number.isFinite(n) ? n : 0)
}

export function formatNumber(value: number | string, locale = 'en-KE'): string {
  const n = typeof value === 'string' ? Number(value) : value
  return new Intl.NumberFormat(locale).format(Number.isFinite(n) ? n : 0)
}

export function formatPercent(value: number | string, locale = 'en-KE'): string {
  const n = typeof value === 'string' ? Number(value) : value
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(Number.isFinite(n) ? n : 0)
}

export function formatDate(value: string | Date, locale = 'en-KE'): string {
  const d = typeof value === 'string' ? new Date(value) : value
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(d)
}

export function Card({ title, subtitle, actions, children }: {
  title?: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  )
}

export function Button({ variant = 'secondary', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' }) {
  return <button className={`btn btn-${variant}`} {...props} />
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function ErrorBanner({ message }: { message?: string }) {
  return message ? <div className="error-banner" role="alert">{message}</div> : null
}

export function Loading() {
  return <div className="loading" role="status">Loading…</div>
}

export function Empty({ text = 'No records yet.' }: { text?: string }) {
  return <div className="empty">{text}</div>
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal({ title, children, onClose, wide = false, dismissOnBackdrop = false, dismissOnEscape = true }: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
  /** Backdrop clicks discard unsaved input by default, so opt in explicitly. */
  dismissOnBackdrop?: boolean
  dismissOnEscape?: boolean
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // Callbacks are often inline (and change every keystroke). Keep the modal's
  // focus/lifecycle effect mount-only so typing never re-runs the focus trap.
  const onCloseRef = useRef(onClose)
  const dismissOnEscapeRef = useRef(dismissOnEscape)
  onCloseRef.current = onClose
  dismissOnEscapeRef.current = dismissOnEscape

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) || [])
      .filter((element) => element.getClientRects().length > 0)

    const items = focusable()
    // Prefer the first form control over the header's close button.
    const initial = items.find((element) => !element.closest('.modal-header')) ?? items[0]
    initial?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissOnEscapeRef.current) {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const current = focusable()
      if (!current.length) return
      const first = current[0]
      const last = current[current.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      } else if (!dialog?.contains(document.activeElement)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      previousFocus?.focus?.()
    }
  }, [])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (dismissOnBackdrop && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label="Close dialog">✕</Button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  )
}

export type Option = { value: string; label: string }

export function useOptions(endpoint: string, labelKey = 'name') {
  const [options, setOptions] = useState<Option[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    const suffix = endpoint.includes('?') ? '&' : '?'
    get<Page<Row>>(`${endpoint}${suffix}limit=200`)
      .then((data) => {
        if (!active) return
        setOptions((data.items || []).map((row) => ({
          value: String(row.id),
          label: String(row[labelKey] ?? row.name ?? row.sku ?? row.code ?? row.username ?? `#${row.id}`),
        })))
        setError('')
      })
      .catch((err) => {
        if (!active) return
        setOptions([])
        setError(errorMessage(err))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [endpoint, labelKey, nonce])

  return { options, error, loading, reload: () => setNonce((value) => value + 1) }
}

export function toneForStatus(status: unknown): 'neutral' | 'good' | 'warn' | 'bad' {
  const value = String(status || '').toUpperCase()
  if (['COMPLETED', 'POSTED', 'ACTIVE', 'RECEIVED', 'DISPENSED', 'ISSUED', 'APPROVED', 'SETTLED'].includes(value)) return 'good'
  if (['DRAFT', 'PARTIAL', 'PARTIALLY_RECEIVED', 'PARTIALLY_DISPENSED', 'ON_LEAVE', 'ORDERED', 'PRESENT', 'LATE', 'SUBMITTED'].includes(value)) return 'warn'
  if (['CANCELLED', 'RETURNED', 'REJECTED', 'INACTIVE', 'ABSENT', 'LEAVE'].includes(value)) return 'bad'
  return 'neutral'
}
