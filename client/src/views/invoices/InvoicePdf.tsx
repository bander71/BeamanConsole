import { Document, Font, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import arimo from '@fontsource/arimo/files/arimo-latin-400-normal.woff?url'
import arimoBold from '@fontsource/arimo/files/arimo-latin-700-normal.woff?url'
import plexMono from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url'
import { addDays, fh, fm2, parse } from '../../lib/format.ts'
import type { InvoiceSettings } from './data.ts'
import { BANNER_URL, docTotals, lineAmount, num, r2, termsLabel, usesBanner, type DocState } from './doc.ts'
import type { timeDetail } from './files.tsx'

// The invoice as a PDF, laid out like InvoicePaper and invoice.css: US Letter, invoice.css's pixel sizes at 0.75 pt
// per px, and embedded fonts (Arimo has Arial's metrics) so the text can be selected, searched and copied as typed.

const abs = (src: string) => new URL(src, location.href).href
Font.register({ family: 'Arimo', fonts: [{ src: abs(arimo) }, { src: abs(arimoBold), fontWeight: 700 }] })
Font.register({ family: 'Plex Mono', src: abs(plexMono) })
// words aren't split with hyphens
Font.registerHyphenationCallback((word) => [word])

const C = { navy: '#111a2a', cream: '#f6f5f0', gold: '#886733', ruleGold: '#ac834a', dot: '#e9a23b', mut: '#5d6370', rule: '#d3cfc4' }
const X = 54 // the page's side margin: 72 px
const FOOT_H = 46 // height of the website band at the foot of the invoice pages
const W = { qty: '11.5%', price: '13.5%', total: '14.5%' }

const s = StyleSheet.create({
  page: { backgroundColor: C.cream, color: C.navy, fontFamily: 'Arimo', fontSize: 10, paddingTop: 30, paddingBottom: FOOT_H + 30 },
  // the banner sits at the very top of page one; later pages start below the top margin
  banner: { width: '100%', marginTop: -30 },
  top: { backgroundColor: C.navy, marginTop: -30, paddingVertical: 30, paddingHorizontal: X, flexDirection: 'row', alignItems: 'center' },
  logo: { fontWeight: 700, fontSize: 33, color: '#fff' },
  sep: { width: 0.75, height: 31.5, backgroundColor: '#3c4555', marginHorizontal: 21 },
  tag: { fontFamily: 'Plex Mono', fontSize: 15, letterSpacing: 3.9, color: '#8794a6', textTransform: 'uppercase' },
  body: { paddingTop: 21, paddingHorizontal: X },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  meta: { fontSize: 11, lineHeight: 1.72 },
  title: { fontWeight: 700, fontSize: 36, letterSpacing: 0.75, lineHeight: 1 },
  parties: { flexDirection: 'row', marginTop: 30 },
  party: { flex: 1, paddingRight: 18 },
  lbl: { fontWeight: 700, color: C.gold, fontSize: 9, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4.5 },
  pname: { fontWeight: 700, fontSize: 10.5, marginBottom: 3 },
  small: { color: C.mut, fontSize: 9, lineHeight: 1.37 },
  table: { marginTop: 21 },
  th: { flexDirection: 'row', backgroundColor: C.navy, color: C.cream, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase' },
  thCell: { paddingVertical: 8.25, paddingHorizontal: 13.5 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.75, borderBottomColor: C.rule, alignItems: 'center' },
  td: { paddingVertical: 6, paddingHorizontal: 13.5 },
  sum: { flexDirection: 'row', color: C.mut },
  sumCell: { paddingVertical: 3, paddingHorizontal: 13.5 },
  total: { flexDirection: 'row', borderTopWidth: 1.5, borderTopColor: C.ruleGold, fontWeight: 700, fontSize: 13, marginTop: 3 },
  totalCell: { paddingTop: 9, paddingBottom: 3, paddingHorizontal: 13.5 },
  notes: { marginTop: 19.5 },
  notesLbl: { fontSize: 10, letterSpacing: 0.5, marginBottom: 3 },
  note: { color: C.mut, fontSize: 9, lineHeight: 1.6, marginVertical: 1.5 },
  foot: { position: 'absolute', bottom: 0, left: 0, right: 0, height: FOOT_H, backgroundColor: C.navy, color: C.cream, fontSize: 10.5, letterSpacing: 0.5, textAlign: 'center', justifyContent: 'center' },
  detailPage: { backgroundColor: C.cream, color: C.navy, fontFamily: 'Arimo', fontSize: 10, paddingVertical: 27, paddingHorizontal: X },
  detailH: { fontWeight: 700, fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase', color: C.gold, marginBottom: 7.5 },
})

const c = { textAlign: 'center' } as const
const r = { textAlign: 'right' } as const
const longDate = (d: string) => parse(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
/** Name, then attn, email and address, one per line. */
function Party({ label, name, attn, email, address }: { label: string; name: string; attn: string; email: string; address: string }) {
  return (
    <View style={s.party}>
      <Text style={s.lbl}>{label}</Text>
      <Text style={s.pname}>{name}</Text>
      <Text style={s.small}>{[attn && 'Attn: ' + attn, email, address].filter(Boolean).join('\n')}</Text>
    </View>
  )
}

function Header({ settings: st }: { settings: InvoiceSettings }) {
  if (usesBanner(st)) return <Image style={s.banner} src={abs(BANNER_URL)} />
  const logo = st.logo || 'BEAMAN'
  return (
    <View style={s.top}>
      {/^(data:|https?:|\/)/.test(logo) ? (
        <Image src={/^data:/.test(logo) ? logo : abs(logo)} style={{ maxHeight: 42 }} />
      ) : (
        <Text style={s.logo}>
          {logo.replace(/\.$/, '')}
          <Text style={{ color: C.dot }}>.</Text>
        </Text>
      )}
      {st.tagline && (
        <>
          <View style={s.sep} />
          <Text style={s.tag}>{st.tagline}</Text>
        </>
      )}
    </View>
  )
}

function SumRow({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={big ? s.total : s.sum} wrap={false}>
      <Text style={[big ? s.totalCell : s.sumCell, { flex: 1 }]}>{label}</Text>
      {/* at least the Total column's width, wider when a big total needs it */}
      <Text style={[big ? s.totalCell : s.sumCell, { minWidth: W.total, flexShrink: 0 }, r]}>{value}</Text>
    </View>
  )
}

/** The invoice and its time detail, as a PDF document. */
export function InvoicePdf({ d, settings: st, paid, detail }: { d: DocState; settings: InvoiceSettings; paid: number; detail: ReturnType<typeof timeDetail> }) {
  const t = docTotals(d)
  const notes = [d.memo, st.remitTo ? 'Payment: ' + st.remitTo : '', st.footer].filter(Boolean)
  const taxedLines = d.lines.filter((l) => l.taxable)
  return (
    <Document title={`Invoice ${d.number}`} author={st.company} subject={`Invoice ${d.number} for ${d.billToName}`}>
      <Page size="LETTER" style={s.page}>
        <Header settings={st} />
        <View style={s.body}>
          <View style={s.head}>
            <View style={s.meta}>
              <Text>Date: {longDate(d.issueDate)}</Text>
              <Text>Invoice No. {d.number}</Text>
              <Text>
                Due: {longDate(addDays(d.issueDate, d.termsDays))} ({termsLabel(d.termsDays)})
              </Text>
            </View>
            <Text style={s.title}>INVOICE</Text>
          </View>

          <View style={s.parties}>
            <Party label="Bill to:" name={d.billToName} attn={d.billToAttn} email={d.billToEmail} address={d.billToAddress} />
            <Party label="From:" name={st.company} attn={st.fromAttn} email={st.email} address={st.address} />
          </View>

          <View style={s.table}>
            {/* repeated at the top of each page the lines run onto */}
            <View style={s.th} fixed>
              <Text style={[s.thCell, { flex: 1 }]}>Description</Text>
              <Text style={[s.thCell, { width: W.qty }, c]}>Qty</Text>
              <Text style={[s.thCell, { width: W.price }, r]}>Price</Text>
              <Text style={[s.thCell, { width: W.total }, r]}>Total</Text>
            </View>
            {d.lines.map((l, n) => (
              <View key={n} style={s.tr} wrap={false}>
                <Text style={[s.td, { flex: 1 }]}>{l.description}</Text>
                <Text style={[s.td, { width: W.qty }, c]}>{fh(num(l.qty))}</Text>
                <Text style={[s.td, { width: W.price }, r]}>{fm2(num(l.rate))}</Text>
                <Text style={[s.td, { width: W.total }, r]}>{fm2(lineAmount(l))}</Text>
              </View>
            ))}
            {!d.lines.length && (
              <View style={s.tr}>
                <Text style={[s.td, { color: C.mut }]}>No lines yet.</Text>
              </View>
            )}
            {/* the totals stay together */}
            <View wrap={false} style={{ marginTop: 13.5 }}>
              <SumRow label="Subtotal" value={fm2(t.subtotal)} />
              {t.tax > 0 && (
                <SumRow
                  label={`Sales tax (${fh(d.taxRate * 100)}% on ${taxedLines.every((l) => l.kind === 'product') ? 'hardware' : 'taxable items'})`}
                  value={fm2(t.tax)}
                />
              )}
              {paid > 0 && <SumRow label="Payments received" value={'−' + fm2(paid)} />}
              <SumRow big label={paid ? 'Balance due' : 'Total amount'} value={fm2(paid ? r2(t.total - paid) : t.total)} />
            </View>
          </View>

          <View style={s.notes}>
            {/* the heading moves to the next page rather than sit there alone */}
            <Text style={[s.lbl, s.notesLbl]} minPresenceAhead={14}>
              Notes
            </Text>
            {(notes.length ? notes : ['—']).map((x, n) => (
              <Text key={n} style={s.note}>
                {x}
              </Text>
            ))}
          </View>
        </View>
        {st.website && (
          <View style={s.foot} fixed>
            <Text>{st.website}</Text>
          </View>
        )}
      </Page>

      {detail.length > 0 && (
        <Page size="LETTER" style={s.detailPage}>
          <Text style={s.detailH}>Time detail · {d.number}</Text>
          <View style={s.th} fixed>
            <Text style={[s.thCell, { width: '16%' }]}>Date</Text>
            <Text style={[s.thCell, { width: '34%' }]}>Line</Text>
            <Text style={[s.thCell, { width: W.qty }, c]}>Hours</Text>
            <Text style={[s.thCell, { flex: 1 }]}>Note</Text>
          </View>
          {detail.map((e, n) => (
            <View key={n} style={s.tr} wrap={false}>
              <Text style={[s.td, { width: '16%' }]}>{parse(e.workDate).toLocaleDateString()}</Text>
              <Text style={[s.td, { width: '34%' }]}>{e.line}</Text>
              <Text style={[s.td, { width: W.qty }, c]}>{fh(e.hours)}</Text>
              <Text style={[s.td, { flex: 1 }]}>{e.note || ''}</Text>
            </View>
          ))}
        </Page>
      )}
    </Document>
  )
}
