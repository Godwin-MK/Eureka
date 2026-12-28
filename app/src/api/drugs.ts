import { get, post, query } from './client'

export type DrugRow = {
  id: number
  sku: string
  name: string
  selling_price: string
  quantity: number
  expiry_date: string | null
  /** Present for the owner only. */
  buying_price?: string | null
}

export type DrugPage = { count: number; skip: number; limit: number; items: DrugRow[] }

export type ImportRow = {
  line: number
  name: string
  sku: string
  quantity: number
  buying_price: string
  selling_price: string
  expiry_date: string
}

export type ImportError = { line: number; message: string }

export type ImportPreview = {
  filename: string
  fatal: string | null
  total: number
  valid_count: number
  error_count: number
  errors: ImportError[]
  already_imported: boolean
  rows: ImportRow[]
}

export const listDrugs = (params: { search?: string; skip?: number; limit?: number }) =>
  get<DrugPage>(`/drugs${query(params)}`)

export const previewImport = (content: string, filename: string) =>
  post<ImportPreview>('/drugs/import/preview', { content, filename })

export const commitImport = (content: string, filename: string) =>
  post<{ imported: number; filename: string }>('/drugs/import', { content, filename })

const TEMPLATE = 'name,sku,quantity,buying_price,selling_price,expiry_date\n'

/** Header-only template, so no sample drug is ever imported by accident. */
export function downloadTemplate() {
  const blob = new Blob([TEMPLATE], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'eureka-drugs-template.csv'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}