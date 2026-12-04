import { useId, useState } from 'react'

export type PickOption = { id: string; label: string; hint?: string }

/**
 * A type-to-find box for choosing one record to link, such as a contact to add to an account.
 * Options with the same label get their hint added so each one can still be told apart.
 */
export function LinkPicker({ options, placeholder, action, busy, onPick, onCancel }: {
  options: PickOption[]
  placeholder: string
  action: string
  busy?: boolean
  onPick: (id: string) => void
  onCancel: () => void
}) {
  const listId = useId()
  const [text, setText] = useState('')
  const counts = new Map<string, number>()
  for (const o of options) counts.set(o.label.toLowerCase(), (counts.get(o.label.toLowerCase()) ?? 0) + 1)
  const shown = options.map((o) => ({
    id: o.id,
    value: (counts.get(o.label.toLowerCase())! > 1 && o.hint ? `${o.label} (${o.hint})` : o.label),
    hint: o.hint,
  }))
  const match = shown.find((o) => o.value.toLowerCase() === text.trim().toLowerCase())

  return (
    <form className="row" style={{ gap: 6, marginTop: 6 }}
      onSubmit={(e) => { e.preventDefault(); if (match) onPick(match.id) }}>
      <input className="field" list={listId} value={text} onChange={(e) => setText(e.target.value)} autoFocus
        placeholder={placeholder} aria-label={placeholder} style={{ flex: 1, minWidth: 180 }}
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }} />
      <datalist id={listId}>
        {shown.map((o) => <option key={o.id} value={o.value}>{o.hint && o.hint !== o.value ? o.hint : undefined}</option>)}
      </datalist>
      <button type="submit" className="btn sm primary" disabled={!match || busy}>{busy ? 'Saving…' : action}</button>
      <button type="button" className="btn sm" onClick={onCancel} disabled={busy}>Cancel</button>
    </form>
  )
}
