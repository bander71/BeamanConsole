import { useState } from 'react'
import type { Contact } from '../../api/types.ts'
import { useToast } from '../../components/toast-context.ts'
import { norm } from '../../lib/format.ts'
import { useContactMutations } from './data.ts'

const MAX_SHOWN = 30

const digits = (s: string) => s.replace(/\D/g, '')

/** Shares a name, email or mobile number: the same rule as "Possible duplicates". */
function looksLike(a: Contact, b: Contact) {
  const emails = new Set(a.emails.map((e) => e.toLowerCase()))
  return (norm(a.name).length > 2 && norm(a.name) === norm(b.name))
    || b.emails.some((e) => emails.has(e.toLowerCase()))
    || (digits(a.mobile).length > 2 && digits(a.mobile) === digits(b.mobile))
}

const describe = (c: Contact) => [c.title, c.company, c.emails[0], c.mobile].filter(Boolean).join(' · ') || 'No details'

/** Pick a second record for the same person or company, choose which to keep, and merge them. */
export function ContactMerge({ contact, contacts, onCancel, onMerged }: {
  contact: Contact
  contacts: Contact[]
  onCancel: () => void
  onMerged: (kept: Contact) => void
}) {
  const toast = useToast()
  const { merge } = useContactMutations()
  const [q, setQ] = useState('')
  const [otherId, setOtherId] = useState('')
  const [keepId, setKeepId] = useState(contact.id)

  const others = contacts.filter((c) => c.id !== contact.id)
  const other = others.find((c) => c.id === otherId)

  // Without a search, suggest the likely duplicates.
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = words.length
    ? others.filter((c) => {
        const hay = [c.name, c.company, c.title, c.emails.join(' '), c.mobile].join(' ').toLowerCase()
        return words.every((w) => hay.includes(w))
      })
    : others.filter((c) => looksLike(contact, c))

  function doMerge() {
    if (!other) return
    const from = keepId === contact.id ? other : contact
    merge.mutate({ keepId, fromId: from.id }, {
      onSuccess: (kept) => { toast('Contacts merged'); onMerged(kept) },
      onError: (e) => toast("Couldn't merge the contacts. " + e.message),
    })
  }

  return (
    <>
      <div className="panel-h">
        <h2>Merge {contact.name}</h2>
        <span className="spacer" />
        <button className="btn sm" onClick={onCancel} disabled={merge.isPending}>Cancel</button>
      </div>

      {other ? (
        <>
          <div className="cbody">
            <p className="note">Which record do you want to keep?</p>
            <div role="radiogroup" aria-label="Record to keep">
              {[contact, other].map((c) => (
                <label key={c.id} className={'crow' + (c.id === keepId ? ' sel' : '')}>
                  <input type="radio" name="keep" checked={c.id === keepId} onChange={() => setKeepId(c.id)} />
                  <span className="cmain">
                    <b>{c.name}</b>
                    <span className="sub">{describe(c)}</span>
                  </span>
                  <span className="cchips">{c.id === keepId ? <span className="chip bill">Keep</span> : <span className="chip">Merge in</span>}</span>
                </label>
              ))}
            </div>
            <p className="note">
              The kept record gets the other's emails, tags, notes, activity, trips and opportunities. Its blank fields are filled in;
              where the two differ, the kept value stays and the other is added to its notes.
            </p>
          </div>
          <div className="confirm">
            <strong>The other record is then deleted.</strong>
            <span className="note">This can't be undone.</span>
            <span className="spacer" />
            <button className="btn" onClick={() => { setOtherId(''); setKeepId(contact.id) }} disabled={merge.isPending}>Back</button>
            <button className="btn primary" onClick={doMerge} disabled={merge.isPending}>{merge.isPending ? 'Merging…' : 'Merge contacts'}</button>
          </div>
        </>
      ) : (
        <>
          <div className="cbody">
            <input className="field" type="search" placeholder="Search for the other record by name, company, email…" value={q}
              onChange={(e) => setQ(e.target.value)} aria-label="Search for the record to merge" style={{ width: '100%' }} autoFocus />
            <p className="note">{words.length ? `${matches.length} found` : matches.length ? 'Possible duplicates' : 'No likely duplicates. Search for the other record.'}</p>
          </div>
          <div>
            {matches.slice(0, MAX_SHOWN).map((c) => (
              <button key={c.id} className="crow" onClick={() => setOtherId(c.id)}>
                <span className="cmain">
                  <b>{c.name}</b>
                  <span className="sub">{describe(c)}</span>
                </span>
              </button>
            ))}
            {matches.length > MAX_SHOWN && <p className="note" style={{ padding: '8px 12px' }}>Showing {MAX_SHOWN}. Type more to narrow the list.</p>}
          </div>
        </>
      )}
    </>
  )
}
