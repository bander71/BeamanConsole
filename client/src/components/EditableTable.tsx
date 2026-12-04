import { useMemo, useState, type ReactNode } from 'react'
import type { Draft } from './editable.ts'
import { useToast } from './toast-context.ts'

// A table whose rows can be edited in place, like the prototype's Setup tables.
// Each column says how to show its value and how to edit it.

export interface Column<T> {
  key: string
  label: string
  /** How the value is edited. 'readonly' never becomes an input; 'newOnly' columns are editable only on new rows. */
  edit: 'text' | 'number' | 'date' | 'checkbox' | 'select' | 'readonly'
  newOnly?: boolean
  options?: { value: string; label: string }[]
  /** Choices offered while editing a row (null for a new row), when they differ from `options`. */
  editOptions?: (row: T | null) => { value: string; label: string }[]
  /** The filter in the column heading, when the table has `columnFilters`. Defaults to a select for a select column with a few options, else text. */
  filter?: 'text' | 'select' | 'none'
  numeric?: boolean // right-align
  placeholder?: string
  /** Value shown when not editing. */
  view: (row: T) => ReactNode
  /** The row's value as the editor starts with it. */
  value: (row: T) => string | boolean
}

interface Props<T> {
  title: string
  description: string
  addLabel: string
  columns: Column<T>[]
  rows: T[]
  rowId: (row: T) => string
  /** Starting values for a new row. */
  newRow: () => Draft
  /** Saves the row. Throw an Error with a short message to show it and keep the row open. */
  onSave: (draft: Draft, row: T | null) => Promise<void>
  minWidth?: number
  /** Text the search box matches for a row. Defaults to each column's value (a select's option label). */
  searchText?: (row: T) => string
  /** Whether a row is active, for tables without an Active column (it gets the same Active / Inactive filter). */
  isActive?: (row: T) => boolean
  /** The Active / Inactive filter the table starts with. */
  defaultActiveFilter?: ActiveFilter
  /** Show a filter under each column heading. */
  columnFilters?: boolean
}

type ActiveFilter = '' | 'active' | 'inactive'
type Option = { value: string; label: string }
/** Above this many options, a select column's heading filter is a text box instead. */
const MAX_SELECT_FILTER = 12

/** A column's value as text (a select's option label), for finding and filtering. */
function textOf<T>(c: Column<T>, row: T): string {
  const v = c.value(row)
  if (typeof v === 'boolean') return ''
  return c.edit === 'select' ? (c.options?.find((o) => o.value === v)?.label ?? v) : v
}

const ACTIVE_FILTERS = [['', 'Active and inactive'], ['active', 'Active only'], ['inactive', 'Inactive only']] as const

export function EditableTable<T>({
  title, description, addLabel, columns, rows, rowId, newRow, onSave, minWidth = 640, searchText, isActive, defaultActiveFilter = '', columnFilters,
}: Props<T>) {
  const toast = useToast()
  const [editing, setEditing] = useState<string | null>(null) // a row id, or '__new'
  const [draft, setDraft] = useState<Draft>({})
  const [saving, setSaving] = useState(false)
  const [q, setQ] = useState('')
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>(defaultActiveFilter)
  // Column heading filters by column key: text to find, or for a select filter 'v:' + the chosen value.
  const [colFilter, setColFilter] = useState<Record<string, string>>({})

  // A table with an Active column (or an isActive rule) also gets an Active / Inactive filter.
  const activeCol = columns.find((c) => c.key === 'active' && c.edit === 'checkbox')
  const activeOf = useMemo(() => isActive ?? (activeCol ? (row: T) => !!activeCol.value(row) : null), [isActive, activeCol])

  /** How each column's heading filter works, when the table has them. */
  const filterKinds = useMemo(() => new Map(columns.map((c): [string, 'text' | 'select' | 'none'] => {
    if (!columnFilters || c === activeCol) return [c.key, 'none']
    if (c.filter) return [c.key, c.filter]
    if (c.edit === 'checkbox') return [c.key, 'select']
    return [c.key, c.edit === 'select' && (c.options?.length ?? 0) <= MAX_SELECT_FILTER ? 'select' : 'text']
  })), [columns, columnFilters, activeCol])
  const selectChoices = (c: Column<T>): Option[] => c.edit === 'checkbox' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] : (c.options ?? [])

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const hayOf = searchText ?? ((row: T) => columns.map((c) => textOf(c, row)).join(' '))
    const colTests = columns.flatMap((c) => {
      const f = colFilter[c.key]
      const kind = filterKinds.get(c.key)
      if (!f || kind === 'none') return []
      if (kind === 'select') return [(row: T) => String(c.value(row)) === f.slice(2)]
      const fw = f.trim().toLowerCase().split(/\s+/).filter(Boolean)
      return [(row: T) => { const t = textOf(c, row).toLowerCase(); return fw.every((w) => t.includes(w)) }]
    })
    return rows.filter((row) => {
      if (activeOf && activeFilter && activeOf(row) !== (activeFilter === 'active')) return false
      if (!colTests.every((t) => t(row))) return false
      if (!words.length) return true
      const hay = hayOf(row).toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [rows, columns, q, activeFilter, activeOf, searchText, colFilter, filterKinds])
  const filtered = shown.length !== rows.length
  const changedFilters = !!q || activeFilter !== defaultActiveFilter || Object.values(colFilter).some(Boolean)
  const clearFilters = () => { setQ(''); setActiveFilter(defaultActiveFilter); setColFilter({}) }

  const start = (row: T | null) => {
    setEditing(row ? rowId(row) : '__new')
    setDraft(row ? Object.fromEntries(columns.map((c) => [c.key, c.value(row)])) : newRow())
  }
  const cancel = () => setEditing(null)

  async function save(row: T | null) {
    setSaving(true)
    try {
      await onSave(draft, row)
      toast('Saved')
      setEditing(null)
    } catch (e) {
      toast((e as Error).message || "Couldn't save.")
    } finally {
      setSaving(false)
    }
  }

  const editor = (c: Column<T>, isNew: boolean, row: T | null) => {
    const v = draft[c.key]
    const set = (value: string | boolean) => setDraft((d) => ({ ...d, [c.key]: value }))
    if (c.edit === 'readonly' || (c.newOnly && !isNew)) {
      return <td key={c.key} className={c.numeric ? 'n num' : undefined}>{row ? c.view(row) : String(v ?? '')}</td>
    }
    if (c.edit === 'checkbox') {
      return <td key={c.key}><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} aria-label={c.label} /></td>
    }
    if (c.edit === 'select') {
      return (
        <td key={c.key}>
          <select className="edit-in" value={String(v ?? '')} onChange={(e) => set(e.target.value)} aria-label={c.label}>
            {(c.editOptions?.(row) ?? c.options)?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </td>
      )
    }
    return (
      <td key={c.key}>
        <input className={'edit-in' + (c.edit === 'number' ? ' num' : '')} type={c.edit === 'date' ? 'date' : 'text'}
          inputMode={c.edit === 'number' ? 'decimal' : undefined} value={String(v ?? '')} placeholder={c.placeholder}
          onChange={(e) => set(e.target.value)} aria-label={c.label}
          style={c.edit === 'number' ? { textAlign: 'right', width: 80 } : undefined}
          onKeyDown={(e) => { if (e.key === 'Enter') save(row); if (e.key === 'Escape') cancel() }} />
      </td>
    )
  }

  const actions = (row: T | null) => (
    <td className="n">
      <div className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
        <button className="btn sm" onClick={cancel} disabled={saving}>Cancel</button>
        <button className="btn sm primary" onClick={() => save(row)} disabled={saving}>{row ? 'Save' : 'Add'}</button>
      </div>
    </td>
  )

  return (
    <section className="panel">
      <div className="panel-h">
        <h2>{title}</h2>
        <span className="note">{description}</span>
        <span className="spacer" />
        <button className="btn sm" onClick={() => start(null)} disabled={editing === '__new'}>{addLabel}</button>
      </div>
      <div className="panel-h tfilter">
        <input className="field" type="search" placeholder={`Filter ${title.toLowerCase()}…`} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label={`Filter ${title.toLowerCase()}`} style={{ flex: 1, minWidth: 180, maxWidth: 360 }} />
        {activeOf && (
          <select value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as typeof activeFilter)} aria-label={`${title}: active or inactive`}>
            {ACTIVE_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        <span className="note">{filtered ? `${shown.length} of ${rows.length}` : `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`}</span>
        {changedFilters && <button className="btn quiet sm" onClick={clearFilters}>{defaultActiveFilter ? 'Reset filters' : 'Clear filter'}</button>}
      </div>
      <div className="scroll">
        <table style={{ minWidth }}>
          <thead>
            <tr>
              {columns.map((c) => <th key={c.key} className={c.numeric ? 'n' : undefined}>{c.label}</th>)}
              <th />
            </tr>
            {columnFilters && (
              <tr className="colfilter">
                {columns.map((c) => {
                  const kind = filterKinds.get(c.key)
                  const set = (v: string) => setColFilter((f) => ({ ...f, [c.key]: v }))
                  const label = `Filter ${title.toLowerCase()} by ${c.label.toLowerCase()}`
                  return (
                    <th key={c.key} style={{ paddingTop: 0, fontWeight: 'normal' }}>
                      {kind === 'select' && (
                        <select className="edit-in" value={colFilter[c.key] ?? ''} onChange={(e) => set(e.target.value)} aria-label={label}>
                          <option value="">All</option>
                          {selectChoices(c).map((o) => <option key={o.value} value={'v:' + o.value}>{o.label}</option>)}
                        </select>
                      )}
                      {kind === 'text' && (
                        <input className="edit-in" type="search" value={colFilter[c.key] ?? ''} placeholder="Filter…"
                          onChange={(e) => set(e.target.value)} aria-label={label} style={c.numeric ? { textAlign: 'right' } : undefined} />
                      )}
                    </th>
                  )
                })}
                <th />
              </tr>
            )}
          </thead>
          <tbody>
            {editing === '__new' && <tr>{columns.map((c) => editor(c, true, null))}{actions(null)}</tr>}
            {shown.length ? shown.map((row) => {
              const id = rowId(row)
              return editing === id ? (
                <tr key={id}>{columns.map((c) => editor(c, false, row))}{actions(row)}</tr>
              ) : (
                <tr key={id}>
                  {columns.map((c) => <td key={c.key} className={c.numeric ? 'n num' : undefined}>{c.view(row)}</td>)}
                  <td className="n"><button className="btn quiet sm" onClick={() => start(row)}>Edit</button></td>
                </tr>
              )
            }) : editing !== '__new' && <tr><td colSpan={columns.length + 1} className="empty">{rows.length ? 'Nothing matches the filter.' : 'None yet.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}
