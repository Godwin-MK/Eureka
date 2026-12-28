import { get, patch, post } from './client'

export type BranchStatus = 'draft' | 'active'

export type Branch = {
  id: number
  code: string
  name: string
  address: string
  phone: string
  email: string
  owner_id: number | null
  status: BranchStatus
  setup_step: 'details' | 'password' | 'done'
  has_password: boolean
  locked: boolean
  created_at: string
  updated_at: string
}

export type BranchList = {
  multi_branch: boolean
  can_switch: boolean
  setup_pending: boolean
  current_branch_id: number | null
  items: Branch[]
}

export type BranchDetails = {
  code: string
  name: string
  address?: string
  phone?: string
  email?: string
}

export type SwitchedBranch = { branch: { id: number; code: string; name: string } }

export const listBranches = () => get<BranchList>('/branches')
export const createBranch = (details: BranchDetails) => post<Branch>('/branches', details)
export const updateBranch = (id: number, details: BranchDetails) => patch<Branch>(`/branches/${id}`, details)
export const setBranchPassword = (id: number, password: string) =>
  post<Branch>(`/branches/${id}/password`, { password })
export const switchBranch = (code: string, password: string) =>
  post<SwitchedBranch>('/branches/switch', { code, password })