import { useState } from 'react'
import { useCan } from '../../api/auth.ts'
import type { Account, VendorDetails, VendorSensitive } from '../../api/types.ts'
import { Field } from '../../components/Field.tsx'
import { useToast } from '../../components/toast-context.ts'
import { shortDate } from '../../lib/format.ts'
import { fetchVendorSensitive, useVendorDetails, useVendorDetailsMutations, vendorLabel } from './vendorData.ts'
import { VendorForm } from './VendorForm.tsx'
import { VendorStatusPill } from './VendorStatusPill.tsx'

const addressLines = (street: string, city: string, state: string, postal: string, country: string) =>
  [street, [city, [state, postal].filter(Boolean).join(' ')].filter(Boolean).join(', '), country].filter(Boolean).join('\n')

const stamp = (at: string, name: string | null, email: string | null) => `${new Date(at).toLocaleString()} by ${name || email || 'Unknown'}`

/** The vendor part of an account that has the Vendor type. */
export function VendorSection({ account }: { account: Account }) {
  const can = useCan()
  const detailsQ = useVendorDetails()
  const [editing, setEditing] = useState(false)
  if (!can('vendors', 'read')) return null
  const v = detailsQ.data?.get(account.id)

  if (editing) return <VendorForm account={account} vendor={v} onDone={() => setEditing(false)} />
  if (v) return <VendorInfo account={account} vendor={v} onEdit={() => setEditing(true)} />

  return (
    <div>
      <div className="h3">Vendor details</div>
      {detailsQ.isPending ? <p className="note">Loading…</p>
        : detailsQ.isError ? <p className="note">Couldn't load vendor details. {detailsQ.error.message}</p>
          : (
            <div className="row" style={{ gap: 8 }}>
              <span className="note">No tax, payment or bank details yet.</span>
              {can('vendors', 'create') && can('vendors', 'update') && <button className="btn sm" onClick={() => setEditing(true)}>Add vendor details</button>}
            </div>
          )}
    </div>
  )
}

function VendorInfo({ account, vendor: v, onEdit }: { account: Account; vendor: VendorDetails; onEdit: () => void }) {
  const toast = useToast()
  const can = useCan()
  const { remove } = useVendorDetailsMutations(account.id)
  const [confirmRemove, setConfirmRemove] = useState(false)
  // Tied to the save it was read from, so an edit hides it again.
  const [revealed, setRevealed] = useState<{ at: string; data: VendorSensitive } | null>(null)
  const [revealing, setRevealing] = useState(false)
  const secret = revealed?.at === v.updatedAt ? revealed.data : null

  const remit = v.remitSameAsMailing
    ? (account.address ? 'Same as the account address' : '')
    : addressLines(v.remitStreet, v.remitCity, v.remitState, v.remitPostalCode, v.remitCountry)
  const canSeeSecrets = can('vendors', 'update') && (v.hasTaxId || v.hasBankDetails)

  async function reveal() {
    if (secret) return setRevealed(null)
    setRevealing(true)
    try {
      setRevealed({ at: v.updatedAt, data: await fetchVendorSensitive(account.id) })
    } catch (e) {
      toast("Couldn't show the details. " + (e as Error).message)
    } finally {
      setRevealing(false)
    }
  }

  const doRemove = () =>
    remove.mutate(undefined, {
      onSuccess: () => toast('Vendor details removed'),
      onError: (e) => { setConfirmRemove(false); toast("Couldn't remove the vendor details. " + e.message) },
    })

  const b = secret?.bank
  return (
    <div>
      <div className="row" style={{ gap: 6, marginBottom: 8 }}>
        <h3 className="h3" style={{ margin: 0 }}>Vendor details</h3>
        <span className="chip">{vendorLabel(v)}</span>
        <span className="chip">{v.category}</span>
        <VendorStatusPill status={v.status} />
        <span className="spacer" />
        {can('vendors', 'delete') && <button className="btn quiet sm danger" onClick={() => setConfirmRemove(true)}>Remove</button>}
        {can('vendors', 'update') && <button className="btn sm" onClick={onEdit}>Edit vendor details</button>}
      </div>

      {confirmRemove && (
        <div className="confirm">
          <strong>Remove the vendor details?</strong>
          <span className="note">This deletes the saved tax, payment and bank details. The account stays.</span>
          <span className="spacer" />
          <button className="btn" onClick={() => setConfirmRemove(false)}>Cancel</button>
          <button className="btn danger" onClick={doRemove} disabled={remove.isPending}>Remove details</button>
        </div>
      )}

      <div className="cgrid">
        <div>
          {v.legalName && <Field label="Legal name" value={v.legalName} />}
          <Field label="Vendor contact" value={v.contactName} />
          <Field label="Vendor email" value={v.email} copy />
          {remit && <div className="kv"><span className="k">Remit-to</span><span className="v notes">{remit}</span></div>}
          <Field label="Tax ID" value={secret?.taxId ?? (v.hasTaxId ? `••••${v.taxIdLast4}` : 'Not on file')} />
          <Field label="1099 eligible" value={v.is1099 ? 'Yes' : 'No'} />
          <Field label="W-9 / W-8" value={v.taxForm ? `${v.taxForm} received ${shortDate(v.taxFormReceived)}` : v.is1099 ? 'Not received yet' : 'Not received'} />
        </div>
        <div>
          <Field label="Terms" value={v.paymentTerms} />
          <Field label="Method" value={v.paymentMethod || 'Not set'} />
          <Field label="Currency" value={v.currency} />
          {b ? (
            <>
              <Field label="Bank" value={b.bankName} />
              <Field label="Account holder" value={b.accountHolder} />
              <Field label="Account type" value={b.accountType} />
              <Field label="Routing (ABA)" value={b.routingNumber} copy />
              <Field label="Account number" value={b.accountNumber} copy />
              <Field label="SWIFT / BIC" value={b.swiftBic} copy />
              <Field label="IBAN" value={b.iban} copy />
            </>
          ) : (
            <Field label="Bank details" value={v.hasBankDetails ? v.bankSummary : 'Not on file'} />
          )}
          {canSeeSecrets && (
            <div className="row" style={{ marginTop: 8, gap: 8 }}>
              <button className="btn sm" onClick={reveal} disabled={revealing}>{secret ? 'Hide full tax ID and bank details' : 'Show full tax ID and bank details'}</button>
              {!secret && <span className="note">Each view is logged.</span>}
            </div>
          )}
        </div>
      </div>
      <p className="note" style={{ marginBottom: 0 }}>Last updated {stamp(v.updatedAt, v.updatedByName, v.updatedByEmail)}</p>
    </div>
  )
}
