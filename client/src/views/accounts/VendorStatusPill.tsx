import type { VendorStatus } from '../../api/types.ts'

const STATUS_CLASS: Record<VendorStatus, string> = { Active: 'st-approved', 'On hold': 'st-submitted', Inactive: 'st-draft' }

export const VendorStatusPill = ({ status }: { status: VendorStatus }) => <span className={'pill ' + STATUS_CLASS[status]}>{status}</span>
