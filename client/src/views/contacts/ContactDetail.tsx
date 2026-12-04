import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useCan } from '../../api/auth.ts'
import type { Account, Contact } from '../../api/types.ts'
import { ActivityLog } from '../../components/ActivityLog.tsx'
import { Field } from '../../components/Field.tsx'
import { FollowUp } from '../../components/FollowUp.tsx'
import { LinkPicker } from '../../components/LinkPicker.tsx'
import { useToast } from '../../components/toast-context.ts'
import { fm, fmi, md, norm, parse, shortDate } from '../../lib/format.ts'
import { stageClass } from '../../lib/stages.ts'
import { ContactForm } from './ContactForm.tsx'
import { ContactMerge } from './ContactMerge.tsx'
import { contactInitials, isCompany, useContactMutations, useContactSummary } from './data.ts'

export function ContactDetail({ contact: c, contacts, accounts, account, suggested }: {
  contact: Contact
  contacts: Contact[]
  accounts: Account[]
  /** The account this contact is linked to. */
  account: Account | undefined
  /** An account the company name matches, when the contact isn't linked to one. */
  suggested?: Account | undefined
}) {
  const toast = useToast()
  const navigate = useNavigate()
  const can = useCan()
  const [editing, setEditing] = useState(false)
  const [merging, setMerging] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [picking, setPicking] = useState(false)
  const summary = useContactSummary(c.id).data
  const { update, remove } = useContactMutations()

  if (editing) return <ContactForm contact={c} accounts={accounts} onDone={() => setEditing(false)} />
  if (merging) {
    return (
      <ContactMerge contact={c} contacts={contacts} onCancel={() => setMerging(false)}
        // When the other record is the one kept, go to it; this one no longer exists.
        onMerged={(kept) => { setMerging(false); if (kept.id !== c.id) navigate('/contacts/' + kept.id) }} />
    )
  }

  const setFollowUp = (value: string | null) =>
    update.mutate({ id: c.id, followUp: value }, {
      onSuccess: () => toast(value ? 'Follow-up set for ' + parse(value).toLocaleDateString() : 'Follow-up cleared'),
      onError: (e) => toast("Couldn't save. " + e.message),
    })

  const canLink = can('contacts', 'update')

  // Link to an account; fill in the company if it was blank.
  const linkAccount = (accountId: string | null) => {
    const to = accounts.find((x) => x.id === accountId)
    update.mutate({ id: c.id, accountId, ...(to && !c.company.trim() && !isCompany(c) ? { company: to.name } : {}) }, {
      onSuccess: () => { setPicking(false); toast(to ? `Added to ${to.name}` : `Removed from ${account?.name ?? 'the account'}`) },
      onError: (e) => toast("Couldn't save. " + e.message),
    })
  }

  const doDelete = () =>
    remove.mutate(c.id, {
      onSuccess: () => { toast('Contact deleted'); navigate('/contacts') },
      onError: (e) => { setConfirmDelete(false); toast("Couldn't delete the contact. " + e.message) },
    })

  const phones = ([['Mobile', c.mobile], ['Business', c.businessPhone], ['Home', c.homePhone], ['Other', c.otherPhone]] as const).filter(([, v]) => v)
  const people = isCompany(c) ? contacts.filter((x) => !isCompany(x) && norm(x.company) && norm(x.company) === norm(c.name)) : []
  const trips = summary?.trips ?? []
  const opps = summary?.opportunities ?? []

  return (
    <>
      <div className="panel-h chead">
        <span className={'cav lg' + (isCompany(c) ? ' co' : '')} aria-hidden="true">{contactInitials(c)}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row" style={{ gap: 8 }}>
            <h2>
              {c.name}
              {c.nickname && <> <span className="note">“{c.nickname}”</span></>}
            </h2>
            {account && (
              <button className="btn" onClick={() => navigate('/accounts/' + account.id)}
                title={(account.types.includes('Client') ? 'Client' : 'Account') + ' · open the account'}>
                {account.name}
              </button>
            )}
            {c.relationship && <span className="chip">{c.relationship}</span>}
            {c.referralPartner && <span className="chip">Referral Partner</span>}
          </div>
          <div className="note">{c.title || (isCompany(c) ? 'Company' : '')}</div>
        </div>
        <button className="btn" onClick={() => setEditing(true)}>Edit</button>
      </div>

      {confirmDelete && (
        <div className="confirm">
          <strong>Delete {c.name}?</strong>
          <span className="note">Their notes and activity go too. This can't be undone.</span>
          <span className="spacer" />
          <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
          <button className="btn danger" onClick={doDelete} disabled={remove.isPending}>Delete contact</button>
        </div>
      )}

      <div className="cbody">
        <div className="cgrid">
          <div>
            {c.emails.map((e, i) => <Field key={e + i} label={i ? `Email ${i + 1}` : 'Email'} value={e} copy />)}
            {phones.map(([l, v]) => <Field key={l} label={`${l} phone`} value={v} copy />)}
            <Field label="Business address" value={c.businessAddress} />
            <Field label="Home address" value={c.homeAddress} />
            <Field label="Website" value={c.website} />
            <Field label="Birthday" value={c.birthday} />
            <Field label="Keywords" value={c.keywords} />
            <Field label="Category" value={c.category} />
            <Field label="Added" value={c.dateAdded ? shortDate(c.dateAdded) : ''} />
            <Field label="Last contacted" value={summary?.lastActivity ? shortDate(summary.lastActivity) : ''} />
            {!c.emails.length && !phones.length && <p className="note">No email or phone on file.</p>}
          </div>

          <div>
            <h3 className="h3">Opportunities ({opps.length})</h3>
            <ul className="tl">
              {opps.length ? opps.map((o) => (
                <li key={o.id}>
                  <button className="btn quiet sm" onClick={() => navigate('/pipeline/' + o.id)}>{o.name}</button>
                  <span className={'pill ' + stageClass(o.stage)} style={{ marginLeft: 'auto' }}>{o.stage}</span>
                  <span className="num">{fm(o.value)}</span>
                </li>
              )) : <li className="note">No opportunities yet.</li>}
            </ul>
            <button className="btn sm"
              onClick={() => navigate(`/pipeline/new?contact=${c.id}${account ? '&account=' + account.id : ''}`)}>New opportunity</button>

            {trips.length > 0 && (
              <>
                <h3 className="h3">Mileage trips ({trips.length})</h3>
                <ul className="tl">
                  {trips.slice(0, 8).map((t) => (
                    <li key={t.id}>
                      <span className="num">{md(t.tripDate)}/{t.tripDate.slice(2, 4)}</span>
                      <span>{t.purpose}</span>
                      <span className="num" style={{ marginLeft: 'auto' }}>{fmi(t.miles)} mi</span>
                    </li>
                  ))}
                  {trips.length > 8 && <li className="note">and {trips.length - 8} more</li>}
                </ul>
              </>
            )}
          </div>
        </div>
        <div className="logwide">
          <ActivityLog parent={{ contactId: c.id }} placeholder="Add a note or what you talked about" />
        </div>
        {c.notes && <div className="kv"><span className="k">Notes</span><span className="v notes">{c.notes}</span></div>}
        {people.length > 0 && (
          <div className="kv">
            <span className="k">People here</span>
            <span className="v">
              {people.map((p) => <button key={p.id} className="btn quiet sm" onClick={() => navigate('/contacts/' + p.id)}>{p.name}</button>)}
            </span>
          </div>
        )}

        <FollowUp value={c.followUp} onChange={setFollowUp} />

        {(c.tags.length > 0 || c.source) && <div className="row" style={{ gap: 6, paddingTop: 8 }}>
          {c.tags.length > 0 && <span className="note">Tags</span>}
          {c.tags.map((t) => <span className="chip" key={t}>{t}</span>)}
          {c.source && <span className="chip">From {c.source}</span>}
        </div>}
        <div className="row" style={{ gap: 6 }}>
          {canLink && !picking && (account ? (
            <>
              <button className="btn quiet sm" onClick={() => setPicking(true)}>Change account</button>
              <button className="btn quiet sm" onClick={() => linkAccount(null)} disabled={update.isPending}>Remove from account</button>
            </>
          ) : (
            <>
              {suggested && (
                <button className="btn sm" onClick={() => linkAccount(suggested.id)} disabled={update.isPending}
                  title={`The company name matches ${suggested.name}`}>Add to {suggested.name}</button>
              )}
              <button className="btn sm" onClick={() => setPicking(true)}>{suggested ? 'Other account…' : 'Add to account'}</button>
            </>
          ))}
          <span className="spacer" />
          {can('contacts', 'update') && can('contacts', 'delete') && (
            <button className="btn sm" onClick={() => setMerging(true)}>Merge</button>
          )}
          <button className="btn quiet sm danger" onClick={() => setConfirmDelete(true)}>Delete contact</button>
        </div>
        {picking && (
          <LinkPicker
            options={accounts.filter((x) => x.id !== account?.id).map((x) => ({ id: x.id, label: x.name, hint: x.types.join(', ') || undefined }))}
            placeholder="Find an account" action={account ? 'Move' : 'Add'} busy={update.isPending}
            onPick={linkAccount} onCancel={() => setPicking(false)} />
        )}
      </div>
    </>
  )
}
