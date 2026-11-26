import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, getAll, type One } from '../../api/client.ts'
import type { Vendor, VendorInput, VendorSensitive } from '../../api/types.ts'

export const vendorsKey = ['vendors'] as const

export const useVendors = () => useQuery({ queryKey: vendorsKey, queryFn: () => getAll<Vendor>('/vendors') })

/** The full tax ID and bank details. Fetched only when asked for, and never cached. */
export const fetchVendorSensitive = async (id: string) => (await api.get<One<VendorSensitive>>(`/vendors/${id}/sensitive`)).data

export const vendorLabel = (v: Pick<Vendor, 'vendorNumber'>) => `V-${v.vendorNumber}`
export const vendorName = (v: Pick<Vendor, 'legalName' | 'displayName'>) => v.displayName || v.legalName

export function useVendorMutations() {
  const qc = useQueryClient()
  const setOne = (v: Vendor) =>
    qc.setQueryData<Vendor[]>(vendorsKey, (list) => (list ? [...list.filter((x) => x.id !== v.id), v] : list))
  return {
    create: useMutation({
      mutationFn: async (body: VendorInput) => (await api.post<One<Vendor>>('/vendors', body)).data,
      onSuccess: setOne,
    }),
    update: useMutation({
      mutationFn: async ({ id, ...body }: VendorInput & { id: string }) => (await api.patch<One<Vendor>>(`/vendors/${id}`, body)).data,
      onSuccess: setOne,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.del(`/vendors/${id}`),
      onSuccess: (_, id) => qc.setQueryData<Vendor[]>(vendorsKey, (list) => list?.filter((x) => x.id !== id)),
    }),
  }
}
