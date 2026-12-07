# Beaman Console API

Node API between the React frontend and Postgres.

- **Node 24**, which runs TypeScript files directly with no build step
- **Express 5** for routes
- **pg** for Postgres
- **zod** to check request data

## First-time setup

The quick way is `scripts\setup-local.ps1` (see the [main README](../README.md#run-it-locally)): it creates the app's own database and writes `.env` for you. The steps below are for using a PostgreSQL server you manage yourself.

1. Install packages:

   ```bash
   npm install
   ```

2. Create the database. This asks for your `postgres` password:

   ```bash
   createdb -U postgres beaman_console_dev
   ```

3. Copy `.env.example` to `.env` and put your Postgres password in `DATABASE_URL`. `.env` is ignored by git, so the password stays on your machine.

4. Create the tables:

   ```bash
   npm run migrate
   ```

5. Start the API:

   ```bash
   npm run dev
   ```

   It listens on http://localhost:3001/api and restarts when code changes. Check it at http://localhost:3001/api/health.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the API and restart on code changes |
| `npm start` | Start the API |
| `npm run migrate` | Apply any new files in `db/migrations` |
| `npm run import:harvest -- <file.csv> [--apply]` | Import a Harvest detailed time report. Without `--apply` it's a dry run that prints what would happen; with it, it backs up the database to `%LOCALAPPDATA%\BeamanConsole\backups` first. Re-running imports nothing new. Rules and the project/task mapping are in [`src/harvestImport.ts`](src/harvestImport.ts) |
| `npm run import:harvest-invoices -- <file.zip or folder> [--apply]` | Import past Harvest invoice PDFs as sent invoices, paid in full on their due date, numbered `H-<Harvest number>`. Reads them with `pdftotext` (comes with Git for Windows), stores the PDFs in `<data folder>\invoice-files`, backs up the database first with `--apply`, and skips invoices already imported. Rules: [`src/harvestInvoices.ts`](src/harvestInvoices.ts) |
| `npm run import:ledger -- <file.tsv> [--apply]` | Import expenses from a tab-separated spreadsheet export (DESCRIPTION, DATE, AMOUNT, CATEGORY) into the ledger, mapping the sheet's categories to the app's. INCOME rows are skipped because those checks are already invoice payments. Backs up the database first with `--apply` and skips rows already imported. |
| `npm test` | Run the API tests (needs a test database; see below) |
| `npm run typecheck` | Check types with TypeScript |

## Tests

The tests empty every table between runs, so they only run against a database whose name ends in `_test`.

```bash
createdb -U postgres beaman_console_test
```

Then create `server/.env.test` with:

```
DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/beaman_console_test
```

Run `npm test`. The tests create the tables themselves. Requests in the tests are signed in as an admin; use `signInAs('Employee', …)` and `apiAs(token, …)` from `helpers.ts` to act as another role.

## Sign-in and permissions

Everything under `/api` except `/health` and `/auth/*` needs a signed-in user, and each request is checked against the user's role.

### Users and roles

- People sign in with their **Microsoft work account** (Entra ID). An admin adds each person under **Users & roles** first (link in the header, admins only). The first sign-in links the Microsoft account to the user by email.
- Each user has one **role**. Built-in roles: **Admin** (everything, including users and roles), **Manager**, **Accounting**, **Employee** and **Viewer**. Admins can change any role's grid except Admin's, and add roles of their own.
- A role gives **Create / Read / Update / Delete** per area: Timesheet, Approvals, Budgets, Mileage, Pipeline, Accounts, Contacts, Invoices, Accounting, Reports, Employees and Setup. Timesheet and Mileage can also be limited to **own records only**: the user's work is tied to the person ("resource") linked to their user.
- Lists other screens need for drop-downs (projects, tasks, resources, vehicles, employees, mileage rates, invoice settings) can be read by anyone signed in. They include task bill and cost rates.
- Which area and action each endpoint needs is in [`src/auth/permissions.ts`](src/auth/permissions.ts) (`RULES`). An endpoint without a rule is refused for everyone but admins, so a new endpoint needs a rule.
- There is always at least one active admin: the API refuses changes that would leave none.
- Every change (and refused attempt) goes in `audit_log`, shown under Users & roles.

### Sessions

- After sign-in the browser gets an http-only, SameSite=Lax cookie holding a random token. Only the token's SHA-256 is stored, in `sessions`.
- A session ends after `SESSION_IDLE_HOURS` (default 12) without use, and after 7 days regardless. Turning a user off ends their sessions at once. A role change applies on their next request.
- Changes (`POST`/`PUT`/`PATCH`/`DELETE`) sent from another website are refused.

### Settings (`server/.env`)

| Setting | What it's for |
|---|---|
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | The app registration for Microsoft sign-in. Microsoft sign-in is off until all three are set |
| `APP_URL` | Where people open the app. Default `http://localhost:5173`. Microsoft sends people back to `<APP_URL>/api/auth/callback` |
| `ADMIN_EMAILS` | Comma-separated emails that become admins on their first Microsoft sign-in, if no user has that email yet. Use it to get the first admin in |
| `AUTH_DEV_LOGIN` | `true` shows a "sign in as" list on the sign-in page, for development. It only works from this computer (localhost) and is always off on Azure App Service. While there are no users, it lets you create the first admin |
| `SESSION_IDLE_HOURS` | Hours without use before a session ends. Default 12 |

### Setting up Microsoft sign-in

1. In the [Microsoft Entra admin center](https://entra.microsoft.com), go to **App registrations → New registration**.
   - Name: `Beaman Console`.
   - Supported account types: **Accounts in this organizational directory only** (single tenant).
   - Redirect URI: platform **Web**, `http://localhost:5173/api/auth/callback`. On Azure, add `https://<your app address>/api/auth/callback` too.
2. On the app's **Overview** page, copy the **Directory (tenant) ID** and **Application (client) ID** into `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID`.
3. Under **Certificates & secrets → New client secret**, make a secret and copy its **Value** into `ENTRA_CLIENT_SECRET`. Note when it expires.
4. Set `ADMIN_EMAILS` to your work email (or add yourself as an admin first with `AUTH_DEV_LOGIN`).
5. Restart the API. The sign-in page now shows **Sign in with Microsoft**.

The app asks only for `openid profile email`, which needs no admin consent.

### Endpoints

| Request | What it does |
|---|---|
| `GET /auth/options` | `{ microsoft, dev }`: which sign-in methods are on |
| `GET /auth/login?returnTo=/path` | Sends the browser to Microsoft |
| `GET /auth/callback` | Microsoft sends the browser back here; starts the session |
| `POST /auth/logout` | Ends the session |
| `GET /auth/me` | The user, their role, their permissions and the list of areas. `401` when not signed in |
| `GET /auth/dev/users`, `POST /auth/dev/login` | Development sign-in (`AUTH_DEV_LOGIN`): `{ userId }`, or `{ email, name }` to make the first admin while there are no users |
| `GET/POST /admin/users`, `PATCH/DELETE /admin/users/:id` | Users: `{ email, name?, roleId, resourceId?, active? }`. Admins only |
| `GET/POST /admin/roles`, `PATCH/DELETE /admin/roles/:id` | Roles: `{ name, description?, permissions: { <area>: { create, read, update, delete, ownOnly } } }`. `permissions` replaces the whole grid. Built-in roles can't be deleted; roles in use can't be deleted |
| `GET /admin/audit?limit=` | The latest changes, newest first |

## Endpoints

Everything is under `/api`. Requests and responses are JSON, with camelCase field names (`accountId`, `followUp`). Dates are `YYYY-MM-DD` strings.

### Standard resources

| Path | Table | Filters | `?q=` searches | Date range |
|---|---|---|---|---|
| `/employees` | employees | `active` | name, email | |
| `/resources` | resources | `contractor`, `active`, `employeeId` | name, email | |
| `/accounts` | accounts | `type`, `category` | name, aliases, keywords | |
| `/contacts` | contacts | `accountId`, `category`, `kind` | name, company, emails, tags | |
| `/projects` | projects | `accountId`, `type`, `code` | code, name | |
| `/opportunities` | opportunities | `stage`, `accountId`, `repId`, `projectId` | name, description | |
| `/activities` | activities | `contactId`, `accountId`, `opportunityId`, `type` | body | `activity_date` |
| `/tasks` | tasks | `projectId`, `resourceId`, `active`, `taskNumber` | name | |
| `/vehicles` | vehicles | `active` | | |
| `/trips` | trips | `kind`, `resourceId`, `vehicleId`, `accountId` | client, contact, purpose, route | `trip_date` |
| `/ledger` | ledger_entries | `type`, `category`, `resourceId`, `accountId` | payee, memo | `entry_date` |

Each one supports:

| Request | Result |
|---|---|
| `GET /accounts?q=acme&type=Client&limit=50&offset=0` | `{ data: [...], total, limit, offset }` |
| `GET /accounts/:id` | `{ data: {...} }` |
| `POST /accounts` | Creates a record and returns `201` with `{ data }` |
| `PATCH /accounts/:id` | Changes only the fields sent; returns `{ data }` |
| `DELETE /accounts/:id` | `204` |

Date-range resources also take `?from=YYYY-MM-DD&to=YYYY-MM-DD`. `limit` defaults to 100, with a maximum of 500.

The field rules for each resource are in [`src/resources.ts`](src/resources.ts). An account has a list of `types`, and `?type=Vendor` returns every account whose list includes it.

### Other endpoints

| Request | What it does |
|---|---|
| `GET /health` | `{ ok: true }` when the API can reach the database |
| `GET /opportunities/:id/contacts` | Contacts on an opportunity |
| `PUT /opportunities/:id/contacts` | Replace them: `{ "contactIds": [...] }` |
| `GET /opportunity-contacts` | Every opportunity–contact link, as `{ opportunityId, contactId }` (for the pipeline board) |
| `POST /opportunities/:id/convert` | Turn an opportunity into a project: `{ code, name, type?, startDate? }`. Creates the project for the opportunity's account with the opportunity's value as the contract value, links it, and marks the opportunity Won, all in one transaction. `409` if it already has a project or the code is taken |
| `POST /contacts/:id/merge` | Merge a duplicate into this contact: `{ "fromId" }`. Fills blank fields, combines emails, tags and notes (differing values are added to the notes), moves activity, trips and opportunities, and deletes the other. Needs Update and Delete on Contacts |
| `POST /contacts/import/linkedin` | Merge LinkedIn connections into Contacts: `{ rows: [{ firstName, lastName, url, email, company, position, connectedOn }], apply? }`. Matches existing contacts by LinkedIn link (in website or notes), then email, then a single contact with that name; fills only blank title, company (and its account), email and link, and adds a `LinkedIn` tag. Unmatched rows become new contacts with source `LinkedIn`; rows with no name are skipped. Without `apply: true` it's a preview: it runs the same steps, rolls them back and returns the counts (matched, updated, added, left out by reason) and lists of what would change |
| `POST /contacts/import/outlook` | Merge an Outlook contact list into Contacts: `{ rows: [{ name, emails, company, title, mobile, businessPhone, homePhone, signaturePhones }], ownEmails?, includeAutomated?, apply? }`. Skips your own addresses (`ownEmails`, plus employees' emails and names) and, unless `includeAutomated`, automated senders and shared inboxes (no-reply, notifications, support@, billing@, ap@…). Rows with the same name become one person. Matches existing contacts by email, then a single contact with that name, and fills only blanks (title, company and account, phones, more emails) plus an `Outlook` tag. New contacts get source `Outlook`; with no company, a work email domain links them to an account when at least two, and three quarters or more, of the contacts at that domain belong to it. Same preview/apply behaviour and result shape as the LinkedIn import |
| `GET /invoice-payments?from=&to=` | Every invoice payment, newest first, with its invoice number and client (for the Accounting ledger) |
| `PUT /ledger/:id/attachment?name=bill.pdf` | Attach an invoice to a ledger entry. The request body is the file itself: a PDF, PNG, JPEG, GIF or WebP up to 10 MB. Replaces any earlier one. Needs Update on Accounting. The entry's `attachmentName` is set by this (blank = none) |
| `GET`, `DELETE /ledger/:id/attachment` | Show the attached file in the browser, or remove it. Files are kept in `ledger_attachments`, so database backups include them |
| `GET /vendor-details` | Every account's vendor details (tax, payment and remit-to information), without secrets |
| `GET`, `PUT`, `DELETE /accounts/:id/vendor` | One account's vendor details. `PUT` saves only the fields sent; the first save needs the account to have the `Vendor` type. These go by the Vendor details permission, not Accounts |
| `GET /accounts/:id/vendor/sensitive` | The full tax ID and bank details (needs Update on Vendor details; each view is logged) |
| `GET /mileage-rates` | All mileage rates |
| `GET /mileage-rates/lookup?date=&kind=` | The rate in effect on a date (`kind` is `business` or `charitable`) |
| `PUT /mileage-rates/:kind/:effectiveDate` | Set a rate: `{ "ratePerMile": 0.70 }` |
| `DELETE /mileage-rates/:kind/:effectiveDate` | Remove a rate |
| `GET /settings/invoicing` | Invoice settings (company details, numbering, terms, tax) |
| `PUT /settings/invoicing` | Update any of those fields |

### Timesheets

A timesheet is one resource's week, starting on a Monday. The API sends and receives it as a grid. Each line is one task, with seven daily hour values, Monday first:

```json
{
  "id": "…", "resourceId": "…", "resourceName": "Brad Anderson",
  "weekStart": "2026-11-02", "status": "draft",
  "submittedAt": null, "approvedAt": null, "approvedBy": null, "returnNote": "",
  "lines": [{
    "id": "…", "taskId": "…", "taskNumber": 501, "taskName": "MCE ERP",
    "projectCode": "MCERP", "accountName": "McElroy's", "billRate": 195, "costRate": 195,
    "note": "", "hours": [6.5, 6.5, 6.5, 6.5, 2, 0, 0],
    "billed": [false, false, false, false, false, false, false]
  }],
  "totals": { "hours": 28, "billableHours": 28, "billValue": 5460, "cost": 5460, "days": [6.5, 6.5, 6.5, 6.5, 2, 0, 0] }
}
```

| Request | What it does |
|---|---|
| `GET /resources/:resourceId/timesheets/:weekStart` | The sheet for that week, or an empty draft (`id: null`) if none is saved |
| `PUT /resources/:resourceId/timesheets/:weekStart` | Save the grid: `{ "lines": [{ "taskId", "note", "hours": [7 numbers] }] }`. Replaces all lines, in the order sent, and creates the sheet if needed |
| `POST /resources/:resourceId/timesheets/:weekStart/copy-previous` | Add the task lines from the most recent earlier sheet, with zero hours |
| `GET /timesheets?resourceId=&status=&from=&to=` | List sheets with total hours, billable hours, billing value and cost. `status=submitted` is the approvals queue |
| `GET /timesheets/:id` | One sheet as a grid |
| `POST /timesheets/:id/submit` | Draft or returned → submitted (needs some hours) |
| `POST /timesheets/:id/recall` | Submitted → draft |
| `POST /timesheets/:id/approve` | Submitted → approved. Optional `{ "approvedBy": employeeId }` |
| `POST /timesheets/:id/return` | Submitted → returned. Optional `{ "note": "reason" }` |
| `POST /timesheets/:id/reopen` | Approved → draft |
| `DELETE /timesheets/:id` | Delete a draft or returned sheet |

Rules:
- Hours can change only while a sheet is draft or returned. Otherwise the API returns `409`.
- Each task appears once per sheet, must belong to that resource, and must be active to be added. A line already on the sheet keeps working if its task is deactivated later.
- Each day's hours are 0–24 per line, and the day's total across lines can't exceed 24.
- Hours that are billed (`billed: true`: on an invoice, or billed outside the app, such as time imported from Harvest as already invoiced) can't be changed or removed, and their sheet can't be deleted.
- Copy-previous skips tasks already on the week and tasks that are now inactive.

### Invoices

An invoice comes back with its lines, the time entries each time line bills, its payments and its totals:

```json
{
  "id": "…", "number": "BC2026-0001", "accountId": "…", "accountName": "McElroy's",
  "status": "sent", "displayStatus": "partial",
  "billToName": "McElroy's", "billToAttn": "Accounts Payable", "billToEmail": "", "billToAddress": "",
  "cadence": "biweekly", "periodStart": "2026-10-26", "periodEnd": "2026-11-08",
  "issueDate": "2026-11-08", "termsDays": 30, "dueDate": "2026-12-08", "taxRate": 0.08, "memo": "",
  "lines": [{ "id": "…", "lineNo": 1, "kind": "time", "taskId": "…", "taskNumber": 501,
              "description": "MCE ERP — Brad Anderson", "quantity": 20, "rate": 195, "amount": 3900,
              "taxable": false, "entries": [{ "timeEntryId": "…", "workDate": "2026-10-26", "hours": 8, "resourceName": "Brad Anderson", "note": "" }] }],
  "payments": [{ "id": "…", "paymentDate": "2026-11-20", "amount": 1000, "method": "Check", "reference": "1042" }],
  "totals": { "subtotal": 3900, "tax": 0, "total": 3900, "paid": 1000, "balance": 2900 }
}
```

`status` is what's stored: `draft`, `sent` or `void`. `displayStatus` is what to show, worked out the same way as the prototype:

| displayStatus | When |
|---|---|
| `draft`, `void` | Same as status |
| `paid` | Sent, and nothing is owed |
| `overdue` | Sent, past the due date, with a balance |
| `partial` | Sent, with some payment |
| `sent` | Sent, with no payment yet |

| Request | What it does |
|---|---|
| `GET /invoices/unbilled?accountId=&from=&to=&includeUnapproved=&includeFlatFee=` | Billable time not yet on an invoice, grouped by account, with the lines a new invoice would get. Unapproved time is included by default; Flat Fee time isn't |
| `POST /invoices` | Create a draft: `{ accountId, from?, to?, cadence?, issueDate?, includeUnapproved?, includeFlatFee?, blank? }`. Pulls in unbilled time, one line per task. Bill-to comes from the account; terms and tax come from invoice settings |
| `GET /invoices?accountId=&status=&from=&to=&q=&source=` | List with totals. `source=app` lists invoices made in the app, `source=harvest` past invoices imported from Harvest (both when left out). `status` is a displayStatus; `from`/`to` filter on issue date; `q` searches number and client |
| `GET /invoices/:id` | One invoice |
| `PATCH /invoices/:id` | Edit a draft: header fields, and optionally `lines` to replace all lines (see below) |
| `POST /invoices/:id/send` | Draft → sent (needs at least one line) |
| `POST /invoices/:id/unsend` | Sent → draft (only with no payments) |
| `POST /invoices/:id/void` | Sent → void (only with no payments). Keeps the lines but frees the hours to bill again |
| `DELETE /invoices/:id` | Delete a draft, freeing its hours |
| `POST /invoices/:id/payments` | Record a payment on a sent invoice: `{ paymentDate?, amount, method?, reference? }`. Can't be more than the balance |
| `DELETE /invoices/:id/payments/:paymentId` | Remove a payment |
| `GET /invoices/:id/file` | The original PDF of an imported invoice, shown in the browser. Files live in `<data folder>\invoice-files`; the data folder is `%USERPROFILE%\BeamanConsoleData` unless `BEAMAN_DATA_DIR` is set |

Editing lines: send the full list in the order you want.

- **Keep an existing line:** `{ "id", "description"?, "rate"?, "quantity"?, "taxable"? }`. The quantity on time lines comes from timesheets and can't be changed.
- **Add a line:** `{ "kind": "manual" | "expense" | "product", "description", "quantity", "rate", "taxable"? }`. Product lines are taxable by default. Negative rates work for discounts or credits.
- **Remove a line:** leave it out. Removing a time line frees its hours.

The API works out each line's amount (quantity × rate).

Rules:
- Only drafts can be edited or deleted.
- Invoice numbers are `<prefix><year>-0001` and count up per year, starting from `firstNumber` in settings. A number can be edited on a draft, but it must stay unique.
- An hour can be on only one invoice. That holds even if two invoices are created at the same moment.
- Tax applies to taxable lines only. **Tax rates are fractions: `0.0865` means 8.65%.** The prototype stored percentages.

### Reports

These are read-only, and the math matches the prototype's screens. Periods are `from`/`to` dates and include both ends. Leave them out for all time. The React app turns choices like "This month" or "Q3" into dates.

| Request | What it returns |
|---|---|
| `GET /reports/budgets` | Each project and its tasks: budget vs actual hours (all statuses, all time), remaining, burn, value, cost and margin. Flat Fee value is budget hours × rate, so overruns show up as lower margin. Projects with no billable task are `internal` and show no value |
| `GET /reports/time?from=&to=&groupBy=` | Hours, billable hours, utilization, billing value, contractor cost, margin and margin %, grouped by `client` (default), `project`, `resource` or `task`, plus totals |
| `GET /reports/time/entries?from=&to=&limit=&offset=` | The day-lines behind that report, newest first, with value, cost, timesheet status and whether each has been billed |
| `GET /reports/pnl?from=&to=&basis=` | Profit and loss with income and expense lines, totals, net and net margin, plus the mileage deduction for the period. See bases below |
| `GET /reports/pnl/contractor-time?from=&to=` | The contractor timesheet entries (hours × cost rate) behind the accrual basis's `Contractors (1099)` expense |
| `GET /reports/pnl/monthly?year=&basis=` | Income, expenses and net for each month of a year |
| `GET /reports/receivables?asOf=` | Open invoice balances by client and by days past due: Current, 1–30, 31–60, 61–90, Over 90 |
| `GET /reports/contractors?year=` | Each 1099 contractor: hours, cost and payments in the year, what's still owed (all time), and whether a 1099-NEC is needed (paid $2,000 or more in the year) |
| `GET /reports/invoicing?year=` | Outstanding and overdue balances, unbilled T&M time, amount invoiced and collected in the year |
| `GET /reports/accounts?year=` | For every account: linked people, hours (all time and in the year), billing value and miles in the year, and last activity (latest of work, notes and trips). Feeds the Accounts list |
| `GET /reports/accounts/:id?year=` | The same for one account, plus its tasks with hours in the year and all time |
| `GET /reports/contacts` | For every contact: the last date they were contacted (latest logged note or trip). Feeds the Contacts list's "Last contacted" sort and CSV |
| `GET /reports/contacts/:id` | The same for one contact, plus their trips (newest first) and opportunities. Trips match like the prototype: linked to the contact, or for a person, the trip's contact text contains their full name; for a company, the trip's purpose or contact text contains the company name |
| `GET /reports/mileage?from=&to=` | Trips, miles and deduction value (miles × IRS rate on the trip date) by month, client, vehicle and kind |

Profit and loss bases (`basis=accrual` is the default):

- **Cash:**
  - Income is invoice payments received, by client, plus manual ledger income.
  - Expenses are ledger expenses.
- **Accrual:**
  - Income is sent invoices by issue date, by client, plus manual ledger income.
  - Expenses are ledger expenses, but contractor cost comes from timesheet hours × cost rate instead of payments.
- On both bases, draft and void invoices are never revenue. The mileage deduction is shown alongside but isn't counted as an expense.

### Errors

Errors look like `{ "error": { "message": "...", "details": ... } }`.

| Status | When |
|---|---|
| 400 | Bad or missing fields, unknown fields, a value not in an allowed list, malformed JSON, or a link to a record that doesn't exist |
| 401 | Not signed in, or the session ended |
| 403 | The user's role doesn't allow it, it's someone else's record in an "own records only" area, or a change came from another website |
| 404 | The record or endpoint doesn't exist |
| 409 | A duplicate (e.g. same account name), or deleting a record other records still use |

## Code layout

```
src/
├── index.ts        Starts the server
├── app.ts          Builds the Express app and mounts routes
├── config.ts       Reads settings from the environment
├── db.ts           Postgres pool, type handling, camelCase conversion
├── errors.ts       Turns validation and database errors into HTTP responses
├── migrate.ts      Migration runner (npm run migrate); also adds the built-in roles
├── auth/
│   ├── permissions.ts  Areas, the rule for each endpoint, built-in roles
│   └── session.ts      Session cookie, sign-in check, permission check, audit log
├── harvestInvoices.ts  Harvest invoice import: reading the PDF text, importing as paid invoices
├── harvestImport.ts  Harvest time import: mapping and rules (run by scripts/import-harvest.ts)
├── crud.ts         Builds standard routes from a resource definition
├── resources.ts    Field rules for each standard resource
├── importHelpers.ts  Matching rules shared by the contact imports
└── routes/
    ├── auth.ts        Microsoft sign-in, development sign-in, sign-out, who am I
    ├── admin.ts       Users, roles, audit log (admins only)
    ├── extra.ts       Endpoints that don't fit the standard pattern
    ├── contactImport.ts  LinkedIn connections import
    ├── outlookImport.ts  Outlook contacts import
    ├── timesheets.ts  Weekly grid, status flow, copy-previous
    ├── invoices.ts    Unbilled time, drafts, lines, send/void, payments
    └── reports.ts     Budgets, time, P&L, receivables, contractors, mileage
scripts/
├── backup.ts          Backs up the database before an import
├── import-harvest-invoices.ts  Unpacks and reads Harvest invoice PDFs, stores them, imports (npm run import:harvest-invoices)
├── import-ledger.ts           Imports expenses from a spreadsheet export into the ledger (npm run import:ledger)
└── import-harvest.ts   Reads a Harvest CSV, backs up, imports (npm run import:harvest)
test/
├── helpers.ts           Starts the app against the test database, signed in as an admin
├── auth.test.ts         Sign-in, sessions, every role's rights, own records, users and roles
├── api.test.ts
├── contactImport.test.ts
├── timesheets.test.ts
├── invoices.test.ts
├── harvestImport.test.ts
├── harvestInvoices.test.ts
└── reports.test.ts      Checks every report against hand-worked numbers
```

To add a simple table, add a definition to `resources.ts`.

