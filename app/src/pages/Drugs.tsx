import { useEffect, useState, type ChangeEvent } from 'react'
import { errorMessage } from '../api/client'
import {
  commitImport,
  downloadTemplate,
  listDrugs,
  previewImport,
  type DrugPage,
  type ImportPreview,
} from '../api/drugs'
import { useAuth } from '../auth'
import { Badge, Button, Card, Empty, ErrorBanner, Loading, formatDate, formatMoney } from '../components/UI'

const MAX_FILE_BYTES = 1_000_000
const EXPIRY_WARNING_DAYS = 90

function expiryTone(expiry: string | null): 'neutral' | 'good' | 'warn' | 'bad' {
  if (!expiry) return 'neutral'
  const days = (new Date(`${expiry}T00:00:00`).getTime() - Date.now()) / 86_400_000
  if (days < 0) return 'bad'
  if (days <= EXPIRY_WARNING_DAYS) return 'warn'
  return 'good'
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function ImportPanel({ onDone }: { onDone: (message: string) => void }) {
  const [fileName, setFileName] = useState('')
  const [content, setContent] = useState('')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    setFileName('')
    setContent('')
    setPreview(null)
    setError('')
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Choose a .csv file. Download the template to see the expected layout.')
      return
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is larger than 1 MB. Split it into smaller files.')
      return
    }
    try {
      setContent(await file.text())
      setFileName(file.name)
    } catch {
      setError('The file could not be read. Try saving it again.')
    }
  }

  const check = async () => {
    setBusy(true)
    setError('')
    setPreview(null)
    try {
      setPreview(await previewImport(content, fileName))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const canImport = Boolean(
    preview &&
      !preview.fatal &&
      !preview.already_imported &&
      preview.error_count === 0 &&
      preview.valid_count > 0,
  )

  const runImport = async () => {
    if (!canImport) return
    setBusy(true)
    setError('')
    try {
      const result = await commitImport(content, fileName)
      onDone(`Imported ${plural(result.imported, 'drug')} into this branch.`)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Card title="Import drugs" subtitle="Nothing is saved until every row passes the check.">
      <div className="import-steps">
        <div className="field">
          <label htmlFor="drug-file">1. Choose a CSV file</label>
          <input
            id="drug-file"
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(event) => void chooseFile(event)}
          />
          <small className="muted">
            Columns: name, sku, quantity, buying_price, selling_price, expiry_date. Dates as YYYY-MM-DD.
            Save from Excel as "CSV (comma delimited)".
          </small>
        </div>

        <ErrorBanner message={error} />
        {fileName && <p className="muted">Selected: {fileName}</p>}

        <div className="card-actions">
          <Button variant="secondary" disabled={!content || busy} onClick={() => void check()}>
            {busy && !preview ? 'Checking…' : '2. Check file'}
          </Button>
          <Button variant="primary" disabled={!canImport || busy} onClick={() => void runImport()}>
            {preview ? `3. Import ${plural(preview.valid_count, 'drug')}` : '3. Import'}
          </Button>
        </div>
      </div>

      {preview && (
        <div className="import-preview">
          {preview.fatal && <ErrorBanner message={preview.fatal} />}
          {preview.already_imported && (
            <div className="notice-banner" role="status">
              This exact file has already been imported into this branch, so it can't be imported again.
            </div>
          )}

          <p>
            <strong>{preview.total}</strong> read · <strong>{preview.valid_count}</strong> ready ·{' '}
            <strong>{preview.error_count}</strong> with errors
          </p>

          {preview.errors.length > 0 && (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.errors.map((item) => (
                    <tr key={item.line}>
                      <td>{item.line}</td>
                      <td>{item.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview.rows.length > 0 && (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Name</th>
                    <th>SKU</th>
                    <th>Quantity</th>
                    <th>Buying price</th>
                    <th>Selling price</th>
                    <th>Expiry</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.line}>
                      <td>{row.line}</td>
                      <td>{row.name}</td>
                      <td>{row.sku}</td>
                      <td>{row.quantity}</td>
                      <td>{formatMoney(row.buying_price)}</td>
                      <td>{formatMoney(row.selling_price)}</td>
                      <td>{formatDate(row.expiry_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.valid_count > preview.rows.length && (
                <p className="muted">
                  Showing the first {preview.rows.length} of {preview.valid_count} ready rows.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

export default function Drugs() {
  const { user } = useAuth()
  const isOwner = user?.role === 'admin'
  const [data, setData] = useState<DrugPage | null>(null)
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    listDrugs({ search, limit: 200 })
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

  const finishImport = (message: string) => {
    setImporting(false)
    setNotice(message)
    setReload((count) => count + 1)
  }

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Drugs</h1>
          <p className="muted">Stock on hand in this branch, with prices and the earliest expiry.</p>
        </div>
        {isOwner && (
          <div className="card-actions">
            <Button variant="ghost" onClick={() => downloadTemplate()}>Download template</Button>
            <Button
              variant="primary"
              onClick={() => {
                setNotice('')
                setImporting((open) => !open)
              }}
            >
              {importing ? 'Close import' : 'Import drugs'}
            </Button>
          </div>
        )}
      </div>

      <ErrorBanner message={error} />
      {notice && <div className="notice-banner" role="status">{notice}</div>}
      {isOwner && importing && <ImportPanel onDone={finishImport} />}

      <Card title="Drugs" subtitle={data ? `${data.count} active` : undefined}>
        <form
          className="search-form"
          onSubmit={(event) => {
            event.preventDefault()
            setSearch(draft.trim())
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search by name or SKU"
            aria-label="Search drugs"
          />
          <Button type="submit" variant="primary">Search</Button>
        </form>

        {loading && <Loading />}
        {!loading && data && data.items.length === 0 && (
          <Empty text="No drugs yet. Import a CSV file to add them." />
        )}
        {!loading && data && data.items.length > 0 && (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>SKU</th>
                  <th>Quantity</th>
                  {isOwner && <th>Buying price</th>}
                  <th>Selling price</th>
                  <th>Earliest expiry</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((drug) => (
                  <tr key={drug.id}>
                    <td>{drug.name}</td>
                    <td>{drug.sku}</td>
                    <td>
                      {drug.quantity === 0
                        ? <Badge tone="bad">Out of stock</Badge>
                        : drug.quantity.toLocaleString()}
                    </td>
                    {isOwner && (
                      <td>{drug.buying_price ? formatMoney(drug.buying_price) : '—'}</td>
                    )}
                    <td>{formatMoney(drug.selling_price)}</td>
                    <td>
                      {drug.expiry_date
                        ? <Badge tone={expiryTone(drug.expiry_date)}>{formatDate(drug.expiry_date)}</Badge>
                        : '—'}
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