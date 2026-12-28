import { useEffect, useState, type FormEvent } from 'react'
import { errorMessage, get, patch } from '../api/client'
import { useAuth } from '../auth'
import { Badge, Button, Empty, ErrorBanner, Field, Loading, Modal, formatMoney } from '../components/UI'

export type Product = {
  id: number
  sku: string
  name: string
  generic_name: string
  rx_required: boolean
  is_active: boolean
  reorder_level: number
  selling_price: string
  tax_rate: string
}

type ProductPage = { count: number; skip: number; limit: number; items: Product[] }

type Draft = {
  name: string
  generic_name: string
  selling_price: string
  tax_rate: string
  reorder_level: string
  rx_required: boolean
  is_active: boolean
}

const MONEY = /^\d{1,10}(\.\d{1,2})?$/
const WHOLE = /^\d{1,6}$/

function draftFrom(product: Product): Draft {
  return {
    name: product.name,
    generic_name: product.generic_name,
    selling_price: product.selling_price,
    tax_rate: product.tax_rate,
    reorder_level: String(product.reorder_level),
    rx_required: product.rx_required,
    is_active: product.is_active,
  }
}

function EditProduct({ product, onSaved, onClose }: {
  product: Product
  onSaved: () => void
  onClose: () => void
}) {
  const [form, setForm] = useState<Draft>(() => draftFrom(product))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const original = draftFrom(product)

    if (!form.name.trim()) return setError('Name is required.')
    if (!MONEY.test(form.selling_price.trim())) return setError('Selling price must look like 120.00.')
    if (!MONEY.test(form.tax_rate.trim()) || Number(form.tax_rate) > 100) {
      return setError('Tax rate must be between 0 and 100.')
    }
    if (!WHOLE.test(form.reorder_level.trim())) return setError('Reorder level must be a whole number.')

    // Only the fields that changed are sent.
    const changes: Record<string, unknown> = {}
    if (form.name.trim() !== original.name) changes.name = form.name.trim()
    if (form.generic_name.trim() !== original.generic_name) changes.generic_name = form.generic_name.trim()
    if (form.selling_price.trim() !== original.selling_price) changes.selling_price = form.selling_price.trim()
    if (form.tax_rate.trim() !== original.tax_rate) changes.tax_rate = form.tax_rate.trim()
    if (Number(form.reorder_level) !== product.reorder_level) changes.reorder_level = Number(form.reorder_level)
    if (form.rx_required !== original.rx_required) changes.rx_required = form.rx_required
    if (form.is_active !== original.is_active) changes.is_active = form.is_active

    if (Object.keys(changes).length === 0) {
      onClose()
      return
    }

    setBusy(true)
    setError('')
    try {
      await patch(`/catalog/products/${product.id}`, changes)
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={`Edit ${product.name}`} onClose={onClose}>
      <form className="login-form" onSubmit={submit}>
        <ErrorBanner message={error} />
        <div className="form-grid">
          <Field label="Name">
            <input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} required />
          </Field>
          <Field label="Generic name">
            <input value={form.generic_name} onChange={(e) => set('generic_name', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Selling price">
            <input value={form.selling_price} onChange={(e) => set('selling_price', e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Tax %">
            <input value={form.tax_rate} onChange={(e) => set('tax_rate', e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Reorder level">
            <input value={form.reorder_level} onChange={(e) => set('reorder_level', e.target.value)} inputMode="numeric" />
          </Field>
          <Field label="Prescription required">
            <input
              type="checkbox"
              checked={form.rx_required}
              onChange={(e) => set('rx_required', e.target.checked)}
            />
          </Field>
          <Field label="Active">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => set('is_active', e.target.checked)}
            />
          </Field>
        </div>
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export default function Products() {
  const { user } = useAuth()
  // Only the owner can edit. The server enforces this too.
  const isAdmin = user?.role === 'admin'

  const [data, setData] = useState<ProductPage | null>(null)
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Product | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    const params = new URLSearchParams({ limit: '200' })
    if (search) params.set('search', search)
    get<ProductPage>(`/catalog/products?${params.toString()}`)
      .then((result) => {
        if (!active) return
        setData(result)
        setError('')
      })
      .catch((err) => {
        if (active) setError(errorMessage(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [search, reload])

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Products</h1>
          <p className="muted">Products listed for this branch.</p>
        </div>
      </div>

      <form
        className="search-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          setSearch(draft.trim())
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Search by name, SKU or barcode"
          aria-label="Search products"
        />
        <Button type="submit" variant="primary">Search</Button>
      </form>

      <ErrorBanner message={error} />
      {notice && <div className="notice-banner" role="status">{notice}</div>}
      {loading && <Loading />}

      {!loading && data && data.items.length === 0 && <Empty text="No products in this branch yet." />}

      {!loading && data && data.items.length > 0 && (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Name</th>
                <th>Price</th>
                <th>Tax %</th>
                <th>Reorder</th>
                <th>Rx</th>
                <th>Status</th>
                {isAdmin && <th></th>}
              </tr>
            </thead>
            <tbody>
              {data.items.map((product) => (
                <tr key={product.id}>
                  <td>{product.sku}</td>
                  <td>
                    {product.name}
                    {product.generic_name && <small className="muted"> ({product.generic_name})</small>}
                  </td>
                  <td>{formatMoney(product.selling_price)}</td>
                  <td>{product.tax_rate}%</td>
                  <td>{product.reorder_level}</td>
                  <td>{product.rx_required ? <Badge tone="warn">Rx</Badge> : null}</td>
                  <td>
                    {product.is_active
                      ? <Badge tone="good">Active</Badge>
                      : <Badge tone="neutral">Inactive</Badge>}
                  </td>
                  {isAdmin && (
                    <td>
                      <Button variant="ghost" onClick={() => setEditing(product)}>Edit</Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {isAdmin && editing && (
        <EditProduct
          product={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setNotice('Product saved.')
            setReload((count) => count + 1)
          }}
        />
      )}
    </div>
  )
}