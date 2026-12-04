import { pdf } from '@react-pdf/renderer'
import type { Invoice, InvoiceSettings } from './data.ts'
import { toDoc, type DocState } from './doc.ts'
import { timeDetail } from './files.tsx'
import { InvoicePdf } from './InvoicePdf.tsx'

function save(filename: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 1000)
}

/** The invoice as a PDF, with its time detail on the pages after it. */
export async function downloadInvoice(i: Invoice, settings: InvoiceSettings, doc: DocState = toDoc(i)) {
  const blob = await pdf(<InvoicePdf d={doc} settings={settings} paid={i.totals.paid} detail={timeDetail(i)} />).toBlob()
  save(`Invoice ${doc.number}.pdf`, blob)
}
