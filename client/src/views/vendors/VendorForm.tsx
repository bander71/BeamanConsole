import { useState } from 'react'
import { ApiError } from '../../api/client.ts'
import {
  type BankDetails, PAYMENT_TERMS, TAX_FORMS, VENDOR_PAYMENT_METHODS, VENDOR_STATUSES, VENDOR_TYPES, type Vendor, type VendorInput,
} from '../../api/types.ts'
import { useToast } from '../../components/toast-context.ts'
import { fetchVendorSensitive, useVendorMutations, vendorLabel } from './data.ts'

const TEXT = [
  'legalName', 'displayName', 'contactName', 'email', 'phone', 'website',
  'mailStreet', 'mailCity', 'mailState', 'mailPostalCode', 'mailCountry',
  'remitStreet', 'remitCity', 'remitState', 'remitPostalCode', 'remitCountry', 'currency', 'notes',
] as const
type TextField = (typeof TEXT)[number]

const NO_BANK: BankDetails = { bankName: '', accountHolder: '', accountType: 'Checking', routingNumber: '', accountNumber: '', swiftBic: '', iban: '' }

/** What happens to a saved secret on save: keep it, replace it with what's typed, or remove it. */
type SecretMode = 'keep' | 'edit' | 'remove'

/** Add or edit a vendor. Leave `vendor` out to create one. */
export function VendorForm({ vendor, onDone }: { vendor?: Vendor; onDone: (saved?: Vendor) => void }) {
  const toast = useToast()
  const { create, update } = useVendorMutations()
  const [v, setV] = useState<Record<TextField, string>>(() => {
    const start = Object.fromEntries(TEXT.map((f) => [f, vendor?.[f] ?? ''])) as Record<TextField, string>
    if (!vendor) { start.mailCountry = 'United States'; start.currency = 'USD' }
    return start
  })
  const [type, setType] = useState(vendor?.type ?? 'Supplier')
  const [status, setStatus] = useState(vendor?.status ?? 'Active')
  const [remitSame, setRemitSame] = useState(vendor?.remitSameAsMailing ?? true)
  const [is1099, setIs1099] = useState(vendor?.is1099 ?? false)
  const [taxForm, setTaxForm] = useState(vendor?.taxForm ?? '')
  const [taxFormReceived, setTaxFormReceived] = useState(vendor?.taxFormReceived ?? '')
  const [terms, setTerms] = useState(vendor?.paymentTerms ?? 'Net 30')
  const [method, setMethod] = useState(vendor?.paymentMethod ?? '')

  const [taxMode, setTaxMode] = useState<SecretMode>(vendor?.hasTaxId ? 'keep' : 'edit')
  const [taxId, setTaxId] = useState('')
  const [bankMode, setBankMode] = useState<SecretMode>('keep')
  const [bank, setBank] = useState<BankDetails>(NO_BANK)
  const [loadingSecret, setLoadingSecret] = useState(false)
  const saving = create.isPending || update.isPending

  const bind = (f: TextField) => ({ value: v[f], onChange: (e: { target: { value: string } }) => setV({ ...v, [f]: e.target.value }) })
  const bindBank = (f: keyof BankDetails) => ({ value: bank[f], onChange: (e: { target: { value: string } }) => setBank({ ...bank, [f]: e.target.value }) })

  /** Changing a saved tax ID or bank account starts from what's saved. */
  async function startEditing(which: 'tax' | 'bank') {
    if (!vendor || (which === 'tax' ? !vendor.hasTaxId : !vendor.hasBankDetails)) {
      if (which === 'tax') setTaxMode('edit'); else { setBank(NO_BANK); setBankMode('edit') }
      return
    }
    setLoadingSecret(true)
    try {
      const s = await fetchVendorSensitive(vendor.id)
      if (which === 'tax') { setTaxId(s.taxId ?? ''); setTaxMode('edit') } else { setBank({ ...NO_BANK, ...s.bank }); setBankMode('edit') }
    } catch (e) {
      toast("Couldn't load the saved details. " + (e as Error).message)
    } finally {
      setLoadingSecret(false)
    }
  }

  async function save() {
    const legalName = v.legalName.trim()
    if (!legalName) return toast('Enter the legal business name.')
    const email = v.email.trim()
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast(`“${email}” doesn't look like an email address.`)
    if (!/^[A-Za-z]{3}$/.test(v.currency.trim())) return toast('Currency is a 3-letter code, like USD.')
    if (taxForm && !taxFormReceived) return toast(`Enter the date the ${taxForm} was received.`)
    if (bankMode === 'edit' && !bank.accountNumber.trim() && !bank.iban.trim()) return toast('Enter the bank account number or IBAN, or cancel adding bank details.')

    const body: VendorInput = {
      ...Object.fromEntries(TEXT.map((f) => [f, v[f].trim()])),
      legalName, type, status, remitSameAsMailing: remitSame, is1099, taxForm,
      taxFormReceived: taxFormReceived || null, paymentTerms: terms, paymentMethod: method,
      currency: v.currency.trim().toUpperCase(),
    }
    if (remitSame) for (const f of ['remitStreet', 'remitCity', 'remitState', 'remitPostalCode', 'remitCountry'] as const) body[f] = ''
    if (taxMode === 'edit') body.taxId = taxId.trim() || null
    if (taxMode === 'remove') body.taxId = null
    if (bankMode === 'edit') body.bank = bank
    if (bankMode === 'remove') body.bank = null
    try {
      const saved = vendor ? await update.mutateAsync({ id: vendor.id, ...body }) : await create.mutateAsync(body)
      toast('Vendor saved')
      onDone(saved)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return toast(`A vendor named ${legalName} already exists.`)
      const details = e instanceof ApiError && Array.isArray(e.details) ? ' ' + e.details.map((d: { message: string }) => d.message).join('. ') : ''
      toast(`Couldn't save the vendor. ${(e as Error).message}.${details}`)
    }
  }

  const address = (p: 'mail' | 'remit') => (
    <>
      <label className="lbl full">Street<input className="field" {...bind(`${p}Street`)} /></label>
      <label className="lbl">City<input className="field" {...bind(`${p}City`)} /></label>
      <label className="lbl">State / province<input className="field" {...bind(`${p}State`)} /></label>
      <label className="lbl">Postal code<input className="field" {...bind(`${p}PostalCode`)} /></label>
      <label className="lbl">Country<input className="field" {...bind(`${p}Country`)} /></label>
    </>
  )
  const heading = (t: string) => <div className="lbl full vsec">{t}</div>

  return (
    <>
      <div className="panel-h">
        <h2>{vendor ? `Edit ${vendor.legalName}` : 'New vendor'}</h2>
        {vendor && <span className="chip">{vendorLabel(vendor)}</span>}
        <span className="spacer" />
        <button className="btn sm" onClick={() => onDone()} disabled={saving}>Cancel</button>
        <button className="btn sm primary" onClick={save} disabled={saving || loadingSecret}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
      <form className="tform" onSubmit={(e) => { e.preventDefault(); save() }} autoComplete="off">
        {heading('Vendor')}
        <label className="lbl">Vendor ID<input className="field" value={vendor ? vendorLabel(vendor) : 'Assigned when saved'} disabled /></label>
        <label className="lbl wide">Legal business name<input className="field" autoFocus {...bind('legalName')} /></label>
        <label className="lbl wide">DBA / display name<input className="field" placeholder="If different" {...bind('displayName')} /></label>
        <label className="lbl">Type
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {VENDOR_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="lbl">Status
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            {VENDOR_STATUSES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>

        {heading('Contact')}
        <label className="lbl wide">Primary contact<input className="field" {...bind('contactName')} /></label>
        <label className="lbl">Email<input className="field" inputMode="email" {...bind('email')} /></label>
        <label className="lbl">Phone<input className="field" inputMode="tel" {...bind('phone')} /></label>
        <label className="lbl wide">Website (optional)<input className="field" placeholder="https://" {...bind('website')} /></label>

        {heading('Mailing / ordering address')}
        {address('mail')}

        {heading('Remit-to (payment) address')}
        <label className="lbl full check">
          <input type="checkbox" checked={remitSame} onChange={(e) => setRemitSame(e.target.checked)} /> Same as the mailing address
        </label>
        {!remitSame && address('remit')}

        {heading('Tax and compliance')}
        <div className="lbl wide">Tax ID (EIN / TIN / VAT)
          {taxMode === 'keep' && vendor?.hasTaxId ? (
            <div className="row secret">
              <span className="num">Saved, ending {vendor.taxIdLast4}</span>
              <button type="button" className="btn sm" onClick={() => startEditing('tax')} disabled={loadingSecret}>Change</button>
              <button type="button" className="btn quiet sm" onClick={() => setTaxMode('remove')}>Remove</button>
            </div>
          ) : taxMode === 'remove' ? (
            <div className="row secret">
              <span className="note">Will be removed when you save.</span>
              <button type="button" className="btn quiet sm" onClick={() => setTaxMode('keep')}>Undo</button>
            </div>
          ) : (
            <input className="field" value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="12-3456789" aria-label="Tax ID" />
          )}
        </div>
        <label className="lbl">W-9 / W-8
          <select value={taxForm} onChange={(e) => setTaxForm(e.target.value as typeof taxForm)}>
            {TAX_FORMS.map((t) => <option key={t} value={t}>{t || 'Not received'}</option>)}
          </select>
        </label>
        <label className="lbl">Date received
          <input className="field" type="date" value={taxFormReceived} onChange={(e) => setTaxFormReceived(e.target.value)} disabled={!taxForm} />
        </label>
        <label className="lbl check">
          <input type="checkbox" checked={is1099} onChange={(e) => setIs1099(e.target.checked)} /> 1099 eligible
        </label>

        {heading('Payment')}
        <label className="lbl">Payment terms
          <select value={terms} onChange={(e) => setTerms(e.target.value as typeof terms)}>
            {PAYMENT_TERMS.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="lbl">Preferred method
          <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            {VENDOR_PAYMENT_METHODS.map((t) => <option key={t} value={t}>{t || 'Not set'}</option>)}
          </select>
        </label>
        <label className="lbl">Currency<input className="field" maxLength={3} {...bind('currency')} /></label>

        <div className="lbl full">Bank details for ACH or wire <span className="note">Stored encrypted.</span>
          {bankMode === 'keep' ? (
            <div className="row secret">
              {vendor?.hasBankDetails ? (
                <>
                  <span className="num">{vendor.bankSummary}</span>
                  <button type="button" className="btn sm" onClick={() => startEditing('bank')} disabled={loadingSecret}>Change</button>
                  <button type="button" className="btn quiet sm" onClick={() => setBankMode('remove')}>Remove</button>
                </>
              ) : (
                <button type="button" className="btn sm" onClick={() => startEditing('bank')}>Add bank details</button>
              )}
            </div>
          ) : bankMode === 'remove' ? (
            <div className="row secret">
              <span className="note">Will be removed when you save.</span>
              <button type="button" className="btn quiet sm" onClick={() => setBankMode('keep')}>Undo</button>
            </div>
          ) : null}
        </div>
        {bankMode === 'edit' && (
          <>
            <label className="lbl wide">Bank name<input className="field" {...bindBank('bankName')} /></label>
            <label className="lbl wide">Account holder<input className="field" {...bindBank('accountHolder')} /></label>
            <label className="lbl">Account type
              <select value={bank.accountType} onChange={(e) => setBank({ ...bank, accountType: e.target.value as BankDetails['accountType'] })}>
                <option>Checking</option><option>Savings</option><option value="">Not set</option>
              </select>
            </label>
            <label className="lbl">Routing (ABA)<input className="field num" inputMode="numeric" maxLength={9} {...bindBank('routingNumber')} /></label>
            <label className="lbl">Account number<input className="field num" {...bindBank('accountNumber')} /></label>
            <label className="lbl">SWIFT / BIC (wire)<input className="field num" {...bindBank('swiftBic')} /></label>
            <label className="lbl wide">IBAN (international)<input className="field num" {...bindBank('iban')} /></label>
            <div className="lbl full">
              <button type="button" className="btn quiet sm" onClick={() => setBankMode('keep')}>Cancel bank changes</button>
            </div>
          </>
        )}

        {heading('Notes')}
        <label className="lbl full"><textarea className="field" rows={4} aria-label="Notes" {...bind('notes')} /></label>
        <button type="submit" hidden />
      </form>
    </>
  )
}
