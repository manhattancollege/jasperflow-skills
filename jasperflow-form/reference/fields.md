# JasperFlow field reference

Every field object shares these keys:

```jsonc
{
  "id": "unique_stable_id",      // required, unique across the WHOLE form
  "type": "text",                // required, see the catalog below
  "label": "First name",         // required for input types; "" for design elements
  "position": { "x": 40, "y": 120, "w": 350, "h": 72 },  // canvas px, top-left origin
  "helpText": "Shown under the label. HTML allowed.",
  "placeholder": "Optional",
  "required": false,
  "readOnly": false,              // shown, but the filler can't change it
  "defaultValue": "Fall 2026",    // pre-filled answer the filler can change
  "layout": { "width": "full" },  // legacy flow layout; harmless alongside position
  "style": { "bold": true, "fontSize": 26, "align": "left" },   // omit color: headings default to MU green
  "validations": [ { "type": "email", "message": "Enter a valid email" } ],
  "conditionalLogic": [ /* see below */ ]
}
```

**Field ids**: letters, digits and underscores, starting with a letter, at most 64
characters (`reason_for_leaving`). That is what the builder allows, and a query bind
(`:termCode`) or an email token (`{{field.reason}}`) can only name an id of that shape.
Once a form is published or answered, its ids are locked, so choose them well.

Two more flags any element can carry:

- `hideInPdf: true` leaves it out of the archival PDF (on-screen instructions that are
  noise in the record). `hideInReview: true` leaves it out of the read-only review that
  approvers and My Forms show. Both only change what is drawn; an answer is still saved.
- `pinnedToBottom: true` marks a footer element (see "House style" in `SKILL.md`).

## Input types

These hold a value and **require a `label`**:
`text` · `textarea` · `number` · `date` · `dropdown` · `radio` · `checkbox` · `file` ·
`signature` · `repeating_table` · `lookup` · `calculated`

| Type | Notes |
|---|---|
| `text` | Single line. Suggested `h: 72`. |
| `textarea` | Multi-line. Suggested `h: 120`. |
| `number` | Numeric. Pair with `min`/`max` validations. |
| `date` | Native date picker; values are `YYYY-MM-DD`. |
| `dropdown` | Needs `options`. Single value. With more than 30 choices it becomes a type-to-search box by itself; nothing to set. |
| `radio` | Needs `options`. Single value. Height ≈ `24 + 26 × options`. |
| `checkbox` | Needs `options`. **Value is an array** — use `contains` in conditions. |
| `file` | Upload. Optional `acceptedFileTypes: [".pdf", ".docx"]`. |
| `signature` | Drawn signature. Suggested `h: 120`. |
| `repeating_table` | Rows the submitter adds (or a query supplies). Needs `columns` (below). |
| `lookup` | Read-only, auto-filled from Banner via `bannerPrefillPath`. |
| `calculated` | Read-only result of a `calculatedFields` formula (`calculatedFieldId`). |

### options (dropdown / radio / checkbox)

```json
"options": [
  { "label": "Better job opportunity", "value": "better_job" },
  { "label": "Other", "value": "other" }
]
```
Give every option a meaningful, stable `value`; conditional rules match on it. Emails
and the PDF show the **label**.

### repeating_table columns

```json
"columns": [
  { "id": "item",   "label": "Item",   "type": "text", "required": true },
  { "id": "kind",   "label": "Kind",   "type": "dropdown",
    "options": [ { "label": "Hardware", "value": "hardware" }, { "label": "Software", "value": "software" } ] },
  { "id": "amount", "label": "Amount", "type": "number", "total": true }
]
```
Column `type`: `text` · `number` · `date` · `dropdown` (add `options`) · `checkbox`.

| Column key | Meaning |
|---|---|
| `required` | Every row must fill it in ("fill in Amount on row 2"). |
| `total` | Number columns: a totals row under the table. |
| `fromColumn` | With the table's `rowsFrom`: the query column this column is filled from (read-only). |
| `hidden` | Kept with the answers for a workflow to use, never shown: on the form, PDF, emails or reports. |
| `countDays` | Number columns: counted, not typed. See "Counting days off" below. |

#### A table filled from a query (`rowsFrom`)

One row per row a `sql_source` returns, up to 500: a class roster with an "Attended?"
column the instructor ticks.

```json
{ "id": "roster", "type": "repeating_table", "label": "Students",
  "rowsFrom": { "sourceId": "class_roster" },
  "columns": [
    { "id": "student_name", "label": "Student",   "type": "text",     "fromColumn": "STUDENT_NAME" },
    { "id": "student_pidm", "label": "PIDM",      "type": "text",     "fromColumn": "PIDM", "hidden": true },
    { "id": "attended",     "label": "Attended?", "type": "checkbox", "required": true }
  ] }
```

- `sourceId` must be a `sql_source` element on the form. Columns with `fromColumn` come
  from the query and can't be edited; the others are the filler's own.
- The server re-runs the query at submit and keeps **its** rows, not what the browser
  sent, so a hidden PIDM column is safe to hand to a Banner write. If the query can't
  run at submit, the submit fails rather than saving the wrong rows.
- Only write the query when the user gives you the table (rule 7 in `SKILL.md`). A
  roster query should also filter on `:pidm` (the instructor) so a section picked from
  a dropdown can't list someone else's class.

#### Per-row decisions (`rowDecisionsBy`)

```json
{ "id": "time_requested", "type": "repeating_table", "label": "Time requested",
  "rowDecisionsBy": "supervisor", "columns": [ … ] }
```

The approver of that workflow **approval** step approves or declines each row (vacation
yes, remote days no) and must decide every row before approving; declining every row
is declining the request. Declined rows are left out of everything after it: Banner
writes, workflow conditions, the Team Calendar and the decision email, which lists each
row's outcome. Not with `filledByStep` on the same table.

### Banner autofill (lookup)

```json
{ "id": "email", "type": "lookup", "label": "Email",
  "bannerPrefillPath": "email", "bannerEmailCode": "auto" }
```
`bannerPrefillPath` — person paths (anyone):

| Path | Fills in |
|---|---|
| `firstName` | First name. |
| `lastName` | Last name. |
| `bannerId` | Banner ID. |
| `email` | Email address from GOREMAL (see `bannerEmailCode`). |

Employment paths (employees only — read from their current Banner job in NBRJOBS,
with the department title from FTVORGN; empty for students or anyone with no active job):

| Path | Fills in |
|---|---|
| `position` | Position number of their current job. |
| `jobTitle` | Job title (the job's description). |
| `department` | Department title; falls back to the org code if there is no title. |
| `departmentCode` | Department org code. |
| `supervisorName` | Their supervisor's full name. |

`bannerEmailCode` (email only): `auto` (by account type) · `MC` (student) · `MCEM` (employee).

## Design / layout elements

No value, `label` may be empty.

| Type | Key properties |
|---|---|
| `heading` | `label` = the heading text; `content` = optional subtitle (HTML). |
| `rich_text` | `content` = the body (HTML). `align`. |
| `divider` | Horizontal rule. `h: 16`. |
| `spacer` | Blank gap. `h` is exact. |
| `image` | `imageUrl` (data URI or app asset path), `imageAlt`, `align`. `h` exact. |
| `shape` | `shapeVariant: rectangle|ellipse`, `style.backgroundColor`, `cornerRadius`, `borderColor`, `borderWidth`. |
| `embed` | `embed: { "url": "https://public.tableau.com/…" }` — allowlisted hosts only. |
| `link` | `link: { "url": "https://…", "text": "Open in Banner" }` — a link built from answers (below). |

### Rich text

`content`, a heading's subtitle and `helpText` are HTML, kept to `p br div span b strong
i em u s ul ol li a`. Links must be `http(s):` or `mailto:`. In an `<ol>`, let the list
number itself: items that start with a typed "1." are shown as plain lines.

### Link element

A link whose address fills in the form's answers. It replaces Softdocs scripts that
opened a Banner page for the student and term picked.

```json
{ "id": "open_shatckn", "type": "link", "label": "Open SHATCKN",
  "link": { "url": "https://banner.example.edu/applicationNavigator?form=SHATCKN&id={{student_id}}&term={{term_code}}",
            "text": "Open this student in SHATCKN" },
  "position": { "x": 40, "y": 600, "w": 720, "h": 32 } }
```

- `{{fieldId}}` (or `{{field.fieldId}}`) is that field's answer, URL-encoded. Several
  choices are joined with commas. Until every answer it uses is filled in, the link
  says what it is waiting for instead of opening.
- `http://` or `https://` only, and **no answer in the site name**: put `{{…}}` after
  the host. An answer can say which term, never which site. Import and publish refuse
  anything else.
- `text` defaults to the `label`. Links are left out of the PDF and reports.
- Don't guess a Banner or other system URL. Use the one the user gives you.

## Advanced (prefer to leave these to the builder)

- `sql_source`: a builder-authored SELECT (`sql: { "sql": "…" }`) that feeds choice
  options, a table, a chart or other fields. It shows its first row to the filler;
  `"hidden": true` inside `sql` keeps it off the screen while it still runs (a query
  that only feeds a dropdown). Omit `sql.connectionId`; it is stripped on export and
  chosen in the app.
- `optionsSource`: binds a choice field's options to a `sql_source` element
  (`sourceElementId`) or carries its own query (`sql`), with `labelColumn` /
  `valueColumn`. A query behind a dropdown loads up to 5,000 choices.
- `fillFrom` — `{ "sourceId": "<id>", "column": "<COLUMN>" }` fills a text, textarea,
  number, date, dropdown, radio or lookup field from a query's row: from a `sql_source`
  element, its first row (the filler's own record); from a dropdown/radio fed by a query,
  the row behind the option picked (pick a student → their ID and email fill in).
  An approver's field (`filledByStep`) can fill from a query too, when that approver
  opens the request.
- `rowsFrom`: a table filled from a query (above).
- `code` — sandboxed HTML/CSS/JS block. `scripts` (`onLoad`, `onChange`, `onSubmit`)
  are per-field hooks in the same sandbox; an `onSubmit` that returns `false` or a
  message stops the submission and shows the message.
- `table` / `chart` — visualisations bound to a `sql_source`.

Don't invent SQL. If a form needs data-driven options you can't verify, use static
`options` and note it for the builder.

### Queries: binds and rules

When you *do* have a confirmed table (the user gave it to you), a `sql_source` query:

- is a single `SELECT` (a `WITH …` CTE is fine, including a recursive one); no
  `INSERT`/`UPDATE`/PL-SQL, no `INTO`, no database links (`@`), no `DBMS_`/`UTL_`,
  no comments, and no `;` except one at the very end;
- qualifies table names with their schema (`saturn.spriden`, `manhattan.gzrtmty`);
- must have every table it reads (and any schema-qualified function it calls)
  allow-listed on the connection, and granted to the Banner account. List them in your
  summary.

Its binds (`:name`; case doesn't matter, as in Oracle) can be only these:

| Bind | Filled with |
|---|---|
| `:bannerId`, `:pidm` | The **submitter's** Banner ID / PIDM. Filled by the server from who is signed in (for an existing request, whoever submitted it). |
| `:approverBannerId`, `:approverPidm` | The approver working the step, again by the server from who is signed in. Empty for the submitter. For queries behind fields an approver fills in. |
| `:<fieldId>` | That field's current answer on this form, e.g. `:termCode` for a term dropdown. The query waits until it's answered. |

Any other bind is an error. Rules that keep a form from becoming a lookup tool:

- **Whose record a query reads always comes from the identity binds, never from an
  answer.** A field can't stand in for `:bannerId` or `:pidm`, and a form never passes
  a Banner ID or PIDM from the browser. An answer may say *which* (a term, a section),
  never *whose*.
- An answer from a field the person **types in** (text, number, date…) can only bind
  into a query that also filters on `:pidm` or `:bannerId`. Otherwise anyone could type
  any ID and read that record, so **publish refuses it**. Feed the bind from a dropdown or
  radio instead (its answer must be one of its choices), or add the identity filter.
- Filter on an identity bind wherever the rows are someone's own, or every user sees
  the same rows.

A `sql_source` element shows its **first row** as label/value pairs (column aliases
become the labels), so shape a "your details" query to return one row:
`SUM(CASE WHEN … END) AS "Vacation used"`.

## Validation rules

```json
"validations": [
  { "type": "minLength", "value": 2, "message": "Too short" },
  { "type": "regex", "value": "^[0-9]{9}$", "message": "9 digits" }
]
```
Types: `required` · `email` · `regex` · `minLength` · `maxLength` · `min` · `max` · `custom`.
(`"required": true` on the field is the normal way to require it.)

## Conditional logic

```json
"conditionalLogic": [
  { "sourceFieldId": "reasons", "operator": "contains", "value": "other",
    "action": "show" }
]
```

- Operators: `eq` · `neq` · `gt` · `lt` · `gte` · `lte` · `contains` · `empty` · `notEmpty`.
- Actions: `show` · `hide` · `require` · `unrequire` · `enable` · `disable` · `setValue`
  (`setValue` also takes `actionValue`).
- The rule lives on the field being affected. `targetFieldId` can redirect it at another
  field, but the default (this field) is what you normally want.
- **`show` hides the field until the rule fires.** `hide` does the opposite: visible until
  it fires. Don't put both on one field.
- Multi-select `checkbox` sources hold an array → use `contains`.

## Approver fields and audiences

A form can have more than one audience: the submitter, and the approver of each
workflow step. Steps are named by their workflow **node id** (see `workflows.md`).

### `filledByStep`: the approver fills it in

```json
{ "id": "supervisor_comments", "type": "textarea", "label": "Supervisor comments",
  "filledByStep": "supervisor" }
```

- The submitter sees it read-only; the approver of step `supervisor` fills it in from
  their approvals inbox before deciding.
- `"required": true` means that approver can't **approve** until it's filled in
  (declining doesn't need it). The submitter is never held to it.
- Typical uses: an approver's signature and date, a decision dropdown, comments.
  Each approver gets **their own** fields: with three approvers who each sign, make
  three signature fields.
- With `fillFrom`, it fills from a query when the approver opens the request, e.g. the
  approver's own details with `:approverBannerId`. Such a field may even be hidden from
  that approver (`hideFrom.steps` naming its own step): it then fills itself when they
  decide. Without `fillFrom`, hiding a field from the step that fills it is a mistake.

### `hideFrom`: who doesn't see it

```json
"hideFrom": { "submitter": true, "steps": ["registrar"] }
```

- On a field or a **page**. `submitter: true` hides it from the person submitting;
  `steps` hides it from those steps' approvers; on a page, `always: true` hides it from
  everyone filling in or approving.
- Hidden keeps it off that person's screen: the server doesn't send it to their
  browser or print it on their PDF copy. The answer is still saved and used by
  exports, workflow conditions and email templates (`{{field.<id>}}`), and staff
  with full access see everything.
- Common pattern: a step's decision is `hideFrom.submitter` while its signature and
  date stay visible.

## Calculated fields

```json
"calculatedFields": [
  { "id": "total", "formula": "ROUND(quantity * price, 2)", "precision": 2 }
]
```
Reference them from a `calculated` field via `"calculatedFieldId": "total"`. Formulas use
other fields' ids, numbers, `+ - * / ( )` and the functions `SUM`, `IF`, `ROUND`, `MIN`,
`MAX`, `ABS`. Nothing else (no comparisons, no text).

## Page settings

```json
"settings": { "showProgress": true, "allowDraft": true,
              "submitConfirmationMessage": "Thanks. HR will be in touch within two days." }
```
Multi-page forms get a clickable page navigator automatically; give each page a clear
`title` since those become the navigator labels. `submitConfirmationMessage` replaces
the standard "your submission was received" message.

A page can be hidden, or shown/hidden by an answer:

```json
{ "id": "grad-page", "title": "Graduation details",
  "conditionalLogic": [{ "sourceFieldId": "graduating", "operator": "eq",
                         "value": "yes", "action": "show" }],
  "hideFrom": { "steps": ["registrar"] },
  "fields": [ … ] }
```

- Page rules take only `show` / `hide` (same operators as fields). With a `show` rule
  the page is hidden until it matches; `hide` wins over `show`.
- A page's rule can't watch a field **on that same page**: once hidden, nobody could
  change it back.
- Hidden pages are skipped (not shown blank) and their questions aren't required.

### Team calendar (time off, remote days)

A form whose answers are **dates people are out** (time off, travel, remote days) shows
up on JasperFlow's **Team Calendar**: the submitter sees their own, and approvers see
the requests they approve. Model the dates as a `repeating_table`, one row per stretch,
with `date` columns for the first and last day, a `dropdown` for the type, and a
`dropdown` for full or half day. Then say which columns are which:

```json
"settings": { "calendar": { "tableFieldId": "time_requested",
  "startColumn": "start_date", "endColumn": "end_date",
  "typeColumn": "leave_type", "portionColumn": "day_portion" } }
```

Without it, the calendar guesses from the first table that has a date column. Type
values containing `vacation`, `sick` or `remote` get their own colours.

### Counting days off (`countDays`)

A `number` column can count each row's **working days** instead of the person typing
them: weekdays from the first to the last day, leaving out the Team Calendar's days off
(holidays, summer Fridays). A row whose portion says "half" counts 0.5. The server
counts again at submit, so the number a workflow writes never comes from the browser.

```json
{ "id": "days", "label": "Days", "type": "number", "total": true,
  "countDays": { "startColumn": "start_date", "endColumn": "end_date",
                 "portionColumn": "day_portion", "byColumn": "leave_type",
                 "notInTotal": ["vacation_carryover"],
                 "notInTotalNote": "{n} carried over from last year",
                 "fiscalYearStart": "07-01" } }
```

| Key | Meaning |
|---|---|
| `startColumn` | Date column, first day (required). |
| `endColumn` | Date column, last day; blank means one day. A last day before the first is refused. |
| `portionColumn` | Dropdown column; a value or label containing "half" counts 0.5 a day. |
| `byColumn` | Dropdown column with each row's type: the table then shows totals by type. |
| `notInTotal` | `byColumn` values left out of the Total (a type with its own allowance). |
| `notInTotalNote` | What follows the Total in brackets for those days; `{n}` is the count. |
| `fiscalYearStart` | `"MM-DD"`. A request crossing into the next fiscal year shows each year's days. |

Every column it names must be in the same table. A row that comes to 0 days (all
weekends or days off) can't be submitted.
