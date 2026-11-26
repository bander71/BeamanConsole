import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { useCan } from '../../api/auth.ts'
import { VENDOR_STATUSES, VENDOR_TYPES, type Vendor, type VendorSensitive, type VendorStatus } from '../../api/types.ts'
import { Field } from '../../components/Field.tsx'
import { useToast } from '../../components/toast-context.ts'
import { initials, shortDate } from '../../lib/format.ts'
import { fetchVendorSensitive, useVendorMutations, useVendors, vendorLabel, vendorName } from './data.ts'
import { VendorForm } from './VendorForm.tsx'

const STATUS_CLASS: Record<VendorStatus, string> = { Active: 'st-approved', 'On hold': 'st-submitted', Inactive: 'st-draft' }
const statusPill = (s: VendorStatus) => <span className={'pill ' + STATUS_CLASS[s]}>{s}</span>
const NO_VENDORS: Vendor[] = []

export function VendorsView() {
  const { id: selectedId } = useParams()
  const navigate = useNavigate()
  const can = useCan()
  const vendorsQ = useVendors()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'' | 'open' | VendorStatus>('open')
  const [type, setType] = useState('')
  const [creating, setCreating] = useState(false)
  const vendors = vendorsQ.data ?? NO_VENDORS

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const v of vendors) c[v.status] = (c[v.status] ?? 0) + 1
    return c
  }, [vendors])

  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return vendors.filter((v) => {
      if (status === 'open' && v.status === 'Inactive') return false
      if (status && status !== 'open' && v.status !== status) return false
      if (type && v.type !== type) return false
      if (words.length) {
        const hay = [vendorLabel(v), v.legalName, v.displayName, v.type, v.contactName, v.email, v.phone, v.mailCity, v.mailState, v.notes].join(' ').toLowerCase()
        if (!words.every((w) => hay.includes(w))) return false
      }
      return true
    }).sort((a, b) => vendorName(a).localeCompare(vendorName(b)))
  }, [vendors, q, status, type])

  const selected = vendors.find((v) => v.id === selectedId)

  if (vendorsQ.isPending) return <div className="panel empty">Loading vendors…</div>
  if (vendorsQ.isError) return <div className="panel empty"><h2>Couldn't load vendors</h2><p className="note">{vendorsQ.error.message}</p></div>

  return (
    <>
      <div className="row">
        <div>
          <div className="eyebrow">Suppliers, contractors and service providers</div>
          <h1>Vendors</h1>
        </div>
        <span className="spacer" />
        {can('vendors', 'create') && <button className="btn primary" onClick={() => setCreating(true)}>Add vendor</button>}
      </div>

      <section className="panel">
        <div className="stats" style={{ borderTop: 0 }}>
          {([
            ['Vendors', vendors.length],
            ['Active', counts.Active ?? 0],
            ['On hold', counts['On hold'] ?? 0],
            ['1099 eligible', vendors.filter((v) => v.is1099 && v.status !== 'Inactive').length],
            ['1099 missing W-9', vendors.filter((v) => v.is1099 && v.status !== 'Inactive' && !v.taxForm).length],
          ] as const).map(([k, val]) => (
            <div className="stat" key={k}><div className="k">{k}</div><div className="v">{val}</div></div>
          ))}
        </div>
      </section>

      <div className="row">
        <input className="field" type="search" placeholder="Search name, vendor ID, contact, city, notes…" value={q}
          onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} aria-label="Search vendors" />
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
          <option value="open">Active and on hold</option>
          <option value="">All statuses</option>
          {VENDOR_STATUSES.map((s) => <option key={s} value={s}>{s} ({counts[s] ?? 0})</option>)}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
          <option value="">All types</option>
          {VENDOR_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
      </div>

      <div className="cwrap">
        <section className="panel clistp">
          <div className="panel-h"><span className="note">{list.length} of {vendors.length}</span></div>
          <div className="clist">
            {list.length ? list.map((v) => (
              <button key={v.id} className={'crow' + (v.id === selectedId ? ' sel' : '')}
                onClick={() => { setCreating(false); navigate('/vendors/' + v.id) }}>
                <span className="cav co" aria-hidden="true">{initials(vendorName(v))}</span>
                <span className="cmain">
                  <b>{vendorName(v)}</b>
                  <span className="sub">{[vendorLabel(v), v.type, v.contactName].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="cchips">
                  {v.is1099 && <span className="chip">1099</span>}
                  {v.status !== 'Active' && statusPill(v.status)}
                </span>
              </button>
            )) : <div className="empty">{vendors.length ? 'No vendors match.' : 'No vendors yet.'}</div>}
          </div>
        </section>
        <section className="panel cdetail">
          {creating ? (
            <VendorForm onDone={(saved) => { setCreating(false); if (saved) navigate('/vendors/' + saved.id) }} />
          ) : selected ? (
            <VendorDetail key={selected.id} vendor={selected} />
          ) : (
            <div className="empty">
              <h2>{selectedId ? 'Vendor not found' : 'Pick a vendor'}</h2>
              <p className="note" style={{ margin: '8px auto 0' }}>Select a vendor to see its contact, tax and payment details.</p>
            </div>
          )}
        </section>
      </div>
    </>
  )
}

const addressLines = (street: string, city: string, state: string, postal: string, country: string) =>
  [street, [city, [state, postal].filter(Boolean).join(' ')].filter(Boolean).join(', '), country].filter(Boolean).join('\n')

const who = (name: string | null, email: string | null) => name || email || 'Unknown'
const stamp = (at: string, name: string | null, email: string | null) => `${new Date(at).toLocaleString()} by ${who(name, email)}`

function VendorDetail({ vendor: v }: { vendor: Vendor }) {
  const toast = useToast()
  const navigate = useNavigate()
  const can = useCan()
  const { remove } = useVendorMutations()
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [secret, setSecret] = useState<VendorSensitive | null>(null)
  const [revealing, setRevealing] = useState(false)

  if (editing) return <VendorForm vendor={v} onDone={() => { setEditing(false); setSecret(null) }} />

  const mailing = addressLines(v.mailStreet, v.mailCity, v.mailState, v.mailPostalCode, v.mailCountry)
  const remit = v.remitSameAsMailing ? (mailing ? 'Same as mailing' : '') : addressLines(v.remitStreet, v.remitCity, v.remitState, v.remitPostalCode, v.remitCountry)
  const canSeeSecrets = can('vendors', 'update') && (v.hasTaxId || v.hasBankDetails)

  async function reveal() {
    if (secret) return setSecret(null)
    setRevealing(true)
    try {
      setSecret(await fetchVendorSensitive(v.id))
    } catch (e) {
      toast("Couldn't show the details. " + (e as Error).message)
    } finally {
      setRevealing(false)
    }
  }

  const doDelete = () =>
    remove.mutate(v.id, {
      onSuccess: () => { toast('Vendor deleted'); navigate('/vendors') },
      onError: (e) => { setConfirmDelete(false); toast("Couldn't delete the vendor. " + e.message) },
    })

  const b = secret?.bank
  return (
    <>
      <div className="panel-h">
        <span className="cav lg co" aria-hidden="true">{initials(vendorName(v))}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <h2 style={{ fontSize: 18 }}>{v.legalName}</h2>
          {v.displayName && <span className="sub">DBA {v.displayName}</span>}
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <span className="chip">{vendorLabel(v)}</span>
            <span className="chip">{v.type}</span>
            {statusPill(v.status)}
          </div>
        </div>
        {can('vendors', 'delete') && <button className="btn quiet sm danger" onClick={() => setConfirmDelete(true)}>Delete</button>}
        {can('vendors', 'update') && <button className="btn sm" onClick={() => setEditing(true)}>Edit</button>}
      </div>

      {confirmDelete && (
        <div className="confirm">
          <strong>Delete {v.legalName}?</strong>
          <span className="note">This removes the vendor and its saved tax and bank details. Setting it Inactive keeps the record.</span>
          <span className="spacer" />
          <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
          <button className="btn danger" onClick={doDelete} disabled={remove.isPending}>Delete vendor</button>
        </div>
      )}

      <div className="cbody">
        <div className="cgrid">
          <div>
            <div className="h3">Contact</div>
            <Field label="Primary contact" value={v.contactName} />
            <Field label="Email" value={v.email} copy />
            <Field label="Phone" value={v.phone} copy />
            <Field label="Website" value={v.website} />
            {!v.contactName && !v.email && !v.phone && !v.website && <p className="note">No contact details yet.</p>}
          </div>
          <div>
            <div className="h3">Addresses</div>
            {mailing && <div className="kv"><span className="k">Mailing / ordering</span><span className="v notes">{mailing}</span></div>}
            {remit && <div className="kv"><span className="k">Remit-to</span><span className="v notes">{remit}</span></div>}
            {!mailing && !remit && <p className="note">No address yet.</p>}
          </div>
          <div>
            <div className="h3">Tax and compliance</div>
            <Field label="Tax ID" value={secret?.taxId ?? (v.hasTaxId ? `••••${v.taxIdLast4}` : 'Not on file')} />
            <Field label="1099 eligible" value={v.is1099 ? 'Yes' : 'No'} />
            <Field label="W-9 / W-8" value={v.taxForm ? `${v.taxForm} received ${shortDate(v.taxFormReceived)}` : v.is1099 ? 'Not received yet' : 'Not received'} />
          </div>
          <div>
            <div className="h3">Payment</div>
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

        {v.notes && (
          <div>
            <div className="h3">Notes</div>
            <div className="kv"><span className="v notes" style={{ gridColumn: '1 / -1' }}>{v.notes}</span></div>
          </div>
        )}

        <div>
          <div className="h3">Record</div>
          <Field label="Created" value={stamp(v.createdAt, v.createdByName, v.createdByEmail)} />
          <Field label="Last updated" value={stamp(v.updatedAt, v.updatedByName, v.updatedByEmail)} />
        </div>
      </div>
    </>
  )
}
