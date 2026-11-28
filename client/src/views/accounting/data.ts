import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, getAll, qs } from '../../api/client.ts'

export const EXP_CATS = [
  'Contractors (1099)', 'Wages & payroll', 'Software & subscriptions', 'Travel', 'Meals', 'Vehicle & fuel', 'Office & supplies',
  'Insurance', 'Professional fees', 'Marketing', 'Equipment', 'Taxes & licenses', 'Income tax payments',
  'Bank & payment fees', 'Other expense',
] as const
export const INC_CATS = ['Consulting revenue (outside invoices)', 'Reimbursements', 'Interest', 'Other income'] as const
export const METHODS = ['ACH', 'Check', 'Card', 'Wire', 'Cash', 'Other'] as const
export const CONTRACTORS = 'Contractors (1099)'

export type Basis = 'cash' | 'accrual'

export interface LedgerEntry {
  id: string
  entryDate: string
  type: 'income' | 'expense'
  category: string
  amount: number
  payee: string
  resourceId: string | null
  accountId: string | null
  method: string | null
  memo: string
  /** Name of the attached invoice file; '' when there isn't one. */
  attachmentName: string
}
/** What can be saved. Leaving out accountId keeps the entry's current one. */
export type LedgerInput = Omit<LedgerEntry, 'id' | 'attachmentName' | 'accountId'> & { accountId?: string | null }

export const attachmentUrl = (entryId: string) => `/api/ledger/${entryId}/attachment`
export const ATTACHMENT_ACCEPT = 'application/pdf,image/png,image/jpeg,image/gif,image/webp'
export const ATTACHMENT_MAX_MB = 10

export interface InvoicePayment {
  id: string
  invoiceId: string
  invoiceNumber: string
  accountId: string
  accountName: string
  paymentDate: string
  amount: number
  method: string | null
  reference: string
}

export interface Pnl {
  from: string
  to: string
  basis: Basis
  income: { category: string; amount: number }[]
  expenses: { category: string; amount: number }[]
  totalIncome: number
  totalExpenses: number
  net: number
  netMargin: number | null
  mileageDeduction: number
}

export interface PnlMonthly {
  year: number
  months: { month: number; income: number; expenses: number; net: number }[]
}

/** One timesheet entry behind the accrual-basis contractor expense. */
export interface ContractorTime {
  timeEntryId: string
  workDate: string
  resourceName: string
  projectCode: string
  taskName: string
  hours: number
  costRate: number
  cost: number
}

type BucketKey = 'current' | 'days1to30' | 'days31to60' | 'days61to90' | 'over90'
export type Aging = Record<BucketKey, number> & { total: number }
export interface Receivables {
  buckets: { key: BucketKey; label: string }[]
  clients: (Aging & { accountId: string; accountName: string })[]
  totals: Aging
  invoices: unknown[]
}

export interface Contractors {
  year: number
  threshold: number
  totalOwed: number
  contractors: { resourceId: string; name: string; hours: number; cost: number; paid: number; owed: number; needs1099: boolean }[]
}

const data = async <T,>(path: string) => (await api.get<{ data: T }>(path)).data
const fresh = { staleTime: 0 }

export const usePnl = (from: string, to: string, basis: Basis) =>
  useQuery({ queryKey: ['reports', 'pnl', from, to, basis], queryFn: () => data<Pnl>('/reports/pnl' + qs({ from, to, basis })), ...fresh })

export const usePnlMonthly = (year: number, basis: Basis) =>
  useQuery({ queryKey: ['reports', 'pnlMonthly', year, basis], queryFn: () => data<PnlMonthly>('/reports/pnl/monthly' + qs({ year, basis })), ...fresh })

export const useContractorTime = (from: string, to: string) =>
  useQuery({ queryKey: ['reports', 'pnlContractorTime', from, to], queryFn: () => data<ContractorTime[]>('/reports/pnl/contractor-time' + qs({ from, to })), ...fresh })

export const useReceivables = () =>
  useQuery({ queryKey: ['reports', 'receivables'], queryFn: () => data<Receivables>('/reports/receivables'), ...fresh })

export const useContractors = (year: number) =>
  useQuery({ queryKey: ['reports', 'contractors', year], queryFn: () => data<Contractors>('/reports/contractors' + qs({ year })), ...fresh })

export const useLedger = (from: string, to: string) =>
  useQuery({ queryKey: ['ledger', from, to], queryFn: () => getAll<LedgerEntry>('/ledger', { from, to }), ...fresh })

export const usePayments = (from: string, to: string) =>
  useQuery({ queryKey: ['invoices', 'payments', from, to], queryFn: () => data<InvoicePayment[]>('/invoice-payments' + qs({ from, to })), ...fresh })

/**
 * Save, update or delete a manual ledger entry, then refresh the books.
 * `file` attaches an invoice (null removes the current one). If the entry saves
 * but the file doesn't, the result carries the reason in `fileError`.
 */
export function useLedgerMutation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (m: { id?: string; body?: LedgerInput; file?: File | null; remove?: boolean }) => {
      if (m.remove) {
        await api.del(`/ledger/${m.id}`)
        return {}
      }
      const saved = m.id
        ? await api.patch<{ data: LedgerEntry }>(`/ledger/${m.id}`, m.body)
        : await api.post<{ data: LedgerEntry }>('/ledger', m.body)
      const path = `/ledger/${saved.data.id}/attachment`
      try {
        if (m.file) await api.put(path + qs({ name: m.file.name }), m.file)
        else if (m.file === null) await api.del(path)
      } catch (err) {
        return { fileError: (err as Error).message }
      }
      return {}
    },
    // Even after a failure: the entry may have been saved before the error.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['ledger'] })
      qc.invalidateQueries({ queryKey: ['reports'] })
    },
  })
}
