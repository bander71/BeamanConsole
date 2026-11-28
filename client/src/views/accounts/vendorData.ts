import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCan } from '../../api/auth.ts'
import { api, getAll, type One } from '../../api/client.ts'
import type { VendorDetails, VendorDetailsInput, VendorSensitive } from '../../api/types.ts'

export const vendorDetailsKey = ['vendor-details'] as const

const byAccount = (rows: VendorDetails[]) => new Map(rows.map((v) => [v.accountId, v]))

/** Every account's vendor details, by account id. Not fetched for roles that can't see them. */
export function useVendorDetails() {
  const can = useCan()
  return useQuery({
    queryKey: vendorDetailsKey,
    queryFn: () => getAll<VendorDetails>('/vendor-details'),
    select: byAccount,
    enabled: can('vendors', 'read'),
  })
}

/** The full tax ID and bank details. Fetched only when asked for, and never cached. */
export const fetchVendorSensitive = async (accountId: string) =>
  (await api.get<One<VendorSensitive>>(`/accounts/${accountId}/vendor/sensitive`)).data

export const vendorLabel = (v: Pick<VendorDetails, 'vendorNumber'>) => `V-${v.vendorNumber}`

export function useVendorDetailsMutations(accountId: string) {
  const qc = useQueryClient()
  const others = (list: VendorDetails[]) => list.filter((x) => x.accountId !== accountId)
  return {
    save: useMutation({
      mutationFn: async (body: VendorDetailsInput) => (await api.put<One<VendorDetails>>(`/accounts/${accountId}/vendor`, body)).data,
      onSuccess: (v) => qc.setQueryData<VendorDetails[]>(vendorDetailsKey, (list) => list && [...others(list), v]),
    }),
    remove: useMutation({
      mutationFn: () => api.del(`/accounts/${accountId}/vendor`),
      onSuccess: () => qc.setQueryData<VendorDetails[]>(vendorDetailsKey, (list) => list && others(list)),
    }),
  }
}
