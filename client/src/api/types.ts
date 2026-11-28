// Shapes returned by the API (see server/README.md).

export const ACCOUNT_TYPES = ['Client', 'Prospect', 'Partner', 'Vendor', 'Network', 'Community', 'Internal'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ACTIVITY_TYPES = ['Note', 'Call', 'Meeting', 'Lunch', 'Email', 'Text'] as const
export type ActivityType = (typeof ACTIVITY_TYPES)[number]

export const STAGES = ['Lead', 'Qualified', 'Scoping', 'Proposal Sent', 'Verbally Committed', 'Won', 'Lost'] as const
export type Stage = (typeof STAGES)[number]

export interface Account {
  id: string
  name: string
  aliases: string[]
  types: AccountType[]
  category: string
  phone: string
  website: string
  address: string
  billingAttn: string
  billingEmail: string
  keywords: string
  notes: string
  source: string
  followUp: string | null
  dateAdded: string | null
  createdAt: string
  updatedAt: string
}

export type AccountInput = Partial<Omit<Account, 'id' | 'createdAt' | 'updatedAt'>>

export interface AccountStats {
  accountId: string
  people: number
  hours: number
  hoursYear: number
  valueYear: number
  milesYear: number
  tripsYear: number
  trips: number
  lastActivity: string | null
}

export interface AccountSummary extends AccountStats {
  year: number
  tasks: {
    taskId: string
    taskNumber: number
    name: string
    type: string
    billRate: number
    active: boolean
    projectCode: string
    projectName: string
    resourceName: string
    hoursYear: number
    hours: number
  }[]
}

export const RELATIONSHIPS = ['Client', 'Prospect', 'Partner', 'Vendor', 'Network', 'Fight Club', 'Personal'] as const

export interface Contact {
  id: string
  accountId: string | null
  kind: string // 'person' or 'company'
  name: string
  firstName: string
  lastName: string
  nickname: string
  title: string
  company: string
  emails: string[]
  mobile: string
  businessPhone: string
  homePhone: string
  otherPhone: string
  businessAddress: string
  homeAddress: string
  website: string
  birthday: string
  category: string
  relationship: string
  referralPartner: boolean
  tags: string[]
  keywords: string
  notes: string
  source: string
  followUp: string | null
  dateAdded: string | null
  createdAt: string
  updatedAt: string
}

export type ContactInput = Partial<Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>>

export interface ContactSummary {
  contactId: string
  lastActivity: string | null
  trips: { id: string; tripDate: string; kind: string; purpose: string; miles: number; clientName: string; contactName: string }[]
  opportunities: { id: string; name: string; stage: Stage; value: number; targetClose: string | null; accountId: string | null }[]
}

export interface Activity {
  id: string
  contactId: string | null
  accountId: string | null
  opportunityId: string | null
  activityDate: string
  type: ActivityType
  body: string
  createdAt: string
}

export interface Resource {
  id: string
  name: string
  email: string
  phone: string
  address: string
  city: string
  state: string
  zip: string
  contractor: boolean
  active: boolean
}

export interface Project {
  id: string
  code: string
  name: string
  type: 'T&M' | 'Flat Fee'
  accountId: string | null
  contractValue: number | null
  startDate: string | null
  endDate: string | null
}

export interface Task {
  id: string
  taskNumber: number
  projectId: string
  resourceId: string
  name: string
  type: 'T&M' | 'Flat Fee'
  billRate: number
  costRate: number
  budgetHours: number
  active: boolean
}

export type TimesheetStatus = 'draft' | 'submitted' | 'approved' | 'returned'

export interface TimesheetLine {
  id: string
  taskId: string
  taskNumber: number
  taskName: string
  taskType: string
  taskActive: boolean
  billRate: number
  costRate: number
  projectId: string
  projectCode: string
  projectName: string
  accountId: string | null
  accountName: string | null
  note: string
  hours: number[]
  billed: boolean[]
}

export interface Timesheet {
  id: string | null
  resourceId: string
  resourceName: string
  weekStart: string
  status: TimesheetStatus
  submittedAt: string | null
  approvedAt: string | null
  approvedBy: string | null
  returnNote: string
  lines: TimesheetLine[]
  totals: { hours: number; billableHours: number; billValue: number; cost: number; days: number[] }
}

/** One row of GET /timesheets (no lines, with totals). */
export interface TimesheetSummary {
  id: string
  resourceId: string
  resourceName: string
  weekStart: string
  status: TimesheetStatus
  submittedAt: string | null
  approvedAt: string | null
  returnNote: string
  totalHours: number
  billableHours: number
  billValue: number
  cost: number
}

export type TripKind = 'business' | 'charitable'

export interface Trip {
  id: string
  tripDate: string
  kind: TripKind
  resourceId: string | null
  vehicleId: string | null
  accountId: string | null
  clientName: string
  contactId: string | null
  contactName: string
  purpose: string
  route: string
  odometerStart: number | null
  odometerEnd: number | null
  miles: number
  createdAt: string
}

export type TripInput = Partial<Omit<Trip, 'id' | 'createdAt'>>

export interface Vehicle {
  id: string
  name: string
  startOdometer: number | null
  active: boolean
}

export interface MileageRate {
  effectiveDate: string
  kind: TripKind
  ratePerMile: number
}

export interface Opportunity {
  id: string
  name: string
  accountId: string | null
  repId: string | null
  projectId: string | null
  stage: Stage
  type: 'T&M' | 'Flat Fee'
  value: number
  targetClose: string | null
  wonAt: string | null
  closedAt: string | null
  description: string
  createdAt: string
  updatedAt: string
}

export type OpportunityInput = Partial<Omit<Opportunity, 'id' | 'createdAt' | 'updatedAt'>>

export interface Employee {
  id: string
  firstName: string
  lastName: string
  title: string
  email: string | null
  phone: string
  active: boolean
}

// ---- vendor details (of an account with the Vendor type) ----

export const VENDOR_CATEGORIES = [
  'Supplier', 'Contractor', 'Service provider', 'Professional services',
  'Software & subscriptions', 'Utility', 'Government / tax agency', 'Other',
] as const
export type VendorCategory = (typeof VENDOR_CATEGORIES)[number]
export const VENDOR_STATUSES = ['Active', 'Inactive', 'On hold'] as const
export type VendorStatus = (typeof VENDOR_STATUSES)[number]
export const TAX_FORMS = ['', 'W-9', 'W-8BEN', 'W-8BEN-E', 'W-8 (other)'] as const
export const PAYMENT_TERMS = ['Due on receipt', 'Net 10', 'Net 15', 'Net 30', 'Net 45', 'Net 60', 'Net 90'] as const
export const VENDOR_PAYMENT_METHODS = ['', 'ACH', 'Check', 'Card', 'Wire'] as const

export interface VendorDetails {
  accountId: string
  vendorNumber: number
  /** Blank when it's the account name. */
  legalName: string
  category: VendorCategory
  status: VendorStatus
  contactName: string
  email: string
  /** True: pay to the account's address. */
  remitSameAsMailing: boolean
  remitStreet: string
  remitCity: string
  remitState: string
  remitPostalCode: string
  remitCountry: string
  /** Last 4 characters only; the full tax ID comes from /accounts/:id/vendor/sensitive. */
  taxIdLast4: string
  hasTaxId: boolean
  is1099: boolean
  taxForm: (typeof TAX_FORMS)[number]
  taxFormReceived: string | null
  paymentTerms: (typeof PAYMENT_TERMS)[number]
  paymentMethod: (typeof VENDOR_PAYMENT_METHODS)[number]
  currency: string
  hasBankDetails: boolean
  /** e.g. "First Bank ••6789" */
  bankSummary: string
  createdAt: string
  createdBy: string | null
  createdByName: string | null
  createdByEmail: string | null
  updatedAt: string
  updatedBy: string | null
  updatedByName: string | null
  updatedByEmail: string | null
}

export interface BankDetails {
  bankName: string
  accountHolder: string
  accountType: 'Checking' | 'Savings' | ''
  routingNumber: string
  accountNumber: string
  swiftBic: string
  iban: string
}

export interface VendorSensitive {
  taxId: string | null
  bank: BankDetails | null
}

type VendorReadOnly = 'accountId' | 'vendorNumber' | 'taxIdLast4' | 'hasTaxId' | 'hasBankDetails' | 'bankSummary'
  | 'createdAt' | 'createdBy' | 'createdByName' | 'createdByEmail' | 'updatedAt' | 'updatedBy' | 'updatedByName' | 'updatedByEmail'
/** taxId / bank: leave out to keep what's saved, null to remove. */
export type VendorDetailsInput = Partial<Omit<VendorDetails, VendorReadOnly>> & { taxId?: string | null; bank?: BankDetails | null }
