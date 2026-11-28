import { useState, type ReactNode } from 'react'
import { fh2, fm2, shortDate } from '../../lib/format.ts'
import { attachmentUrl, useContractorTime, type LedgerEntry } from './data.ts'

interface Props {
  category: string
  amount: number
  from: string
  to: string
  /** The amount comes from timesheet hours (accrual-basis contractors), not the ledger. */
  fromTime: boolean
  /** The ledger expenses in this category; undefined while loading. */
  entries: LedgerEntry[] | undefined
  error: Error | null
  payeeOf: (e: LedgerEntry) => string
  onEdit: (e: LedgerEntry) => void
}

/** An expense line of the profit and loss that opens to show the items making it up. */
export function ExpenseCategory(props: Props) {
  const { category, amount, fromTime } = props
  const [open, setOpen] = useState(false)

  return (
    <>
      <tr className="click" onClick={() => setOpen(!open)}>
        <td style={{ paddingLeft: 22 }}>
          {/* The button's click reaches the row, which does the toggling. */}
          <button type="button" className="disclose" aria-expanded={open}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            {category}
          </button>
          {fromTime && <span className="sub">From timesheet hours × 1099 rates</span>}
        </td>
        <td className="n num">{fm2(amount)}</td>
      </tr>
      {open && (fromTime ? <TimeItems from={props.from} to={props.to} /> : <LedgerItems {...props} />)}
    </>
  )
}

function LedgerItems({ entries, error, payeeOf, onEdit }: Props) {
  if (!entries) return <Message>{error ? error.message : 'Loading…'}</Message>
  return entries.map((e) => (
    <tr key={e.id} className="item click" tabIndex={0} onClick={() => onEdit(e)} onKeyDown={(ev) => ev.key === 'Enter' && onEdit(e)}>
      <td>
        <span className="num">{shortDate(e.entryDate)}</span> · {payeeOf(e) || 'No payee'}
        {e.attachmentName && (
          <>
            {' '}
            <a
              className="chip"
              href={attachmentUrl(e.id)}
              target="_blank"
              rel="noreferrer"
              title={e.attachmentName}
              onClick={(ev) => ev.stopPropagation()}
              onKeyDown={(ev) => ev.stopPropagation()}
            >
              Invoice
            </a>
          </>
        )}
        {e.memo && <span className="sub">{e.memo}</span>}
      </td>
      <td className="n num">{fm2(e.amount)}</td>
    </tr>
  ))
}

function TimeItems({ from, to }: { from: string; to: string }) {
  const { data, error } = useContractorTime(from, to)
  if (!data) return <Message>{error ? error.message : 'Loading…'}</Message>
  return data.map((t) => (
    <tr key={t.timeEntryId} className="item">
      <td>
        <span className="num">{shortDate(t.workDate)}</span> · {t.resourceName}
        <span className="sub">
          {t.projectCode} · {t.taskName} · {fh2(t.hours)} h × {fm2(t.costRate)}
        </span>
      </td>
      <td className="n num">{fm2(t.cost)}</td>
    </tr>
  ))
}

function Message({ children }: { children: ReactNode }) {
  return (
    <tr className="item">
      <td className="note">{children}</td>
      <td />
    </tr>
  )
}
