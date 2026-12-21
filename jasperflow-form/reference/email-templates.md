# JasperFlow email template reference

Every email a workflow sends is rendered from an **email template**, found by its
**key**. JasperFlow ships six system templates; builders add their own (`tpl_…`) for a
step that needs its own wording. Templates are imported as files through **Admin →
Email Templates → Import** (or **Paste JSON**), which **creates or updates by key**.

## When to write one

Write templates when the user wants an email in words of their own: "tell the student
their parking permit is ready", "Finance should see the amount and the justification in
the email". Each becomes a custom template that a workflow step names:

| Where | Property | Without it |
|---|---|---|
| A `notify` step | `notify.templateKey` | The standard `notification` email |
| An `approval`, `information` or `manual_export` step | `emailTemplateKey` (the "you have a task" email) | The standard `assignment` email |

If the standard emails are fine, write no templates and leave both properties out.
Deliver templates **alongside the workflow** that uses them, never on their own.

The decision, returned, reminder and step-failed emails have no per-workflow choice:
they always use the system templates. Changing one of those changes it for **every**
form, so only write a system key when the user explicitly asks to change that email
everywhere.

## The file

Name it `<slug>.email-template.jasperflow.json`. One template:

```json
{
  "schemaVersion": 1,
  "kind": "emailTemplate",
  "key": "tpl_travel_approved",
  "name": "Travel approved",
  "description": "Sent to the submitter when travel is approved",
  "subject": "Your {{formName}} was approved",
  "body": "Hi {{submitterName}},\n\nYour trip to {{field.destination}} is approved.\n\nView your request: {{requestLink}}\n\nOffice of Business Affairs · Manhattan University"
}
```

Several in one file (what you'll usually deliver with a workflow):

```json
{
  "schemaVersion": 1,
  "kind": "emailTemplates",
  "templates": [
    { "key": "tpl_travel_review", "name": "Travel: budget review", "subject": "…", "body": "…" },
    { "key": "tpl_travel_approved", "name": "Travel approved", "subject": "…", "body": "…" }
  ]
}
```

A matching example, used by the example workflow, is in
`example.email-template.jasperflow.json`.

### Rules (the server enforces these)

| Property | Rule |
|---|---|
| `schemaVersion` | `1`. |
| `kind` | `"emailTemplate"` (one) or `"emailTemplates"` (a bundle, 1 to 50 in `templates`). |
| `key` | Optional, but **always write it**: workflows find templates by key. Either `tpl_` followed by lowercase letters, digits or `_` (at most 56 after `tpl_`), or a system key. Left out, it is made from the name: `tpl_` + the lowercased name with every run of other characters turned into `_`, trimmed of `_`, cut to 40 characters (`"Travel approved"` → `tpl_travel_approved`). |
| `name` | Required, 1–100 characters, one line. Unique among the server's templates, ignoring case. |
| `subject` | Required, 1–300 characters, one line. |
| `body` | Required, 1–20,000 characters of **plain text** (see below). |
| `description` | Optional, up to 500 characters: what it's for, shown in the template list. |

- Anything else is an error (a typo like `"subjet"` is caught), as is the same key or
  name twice in one bundle, or control characters in the text.
- A key the server **already has is updated**: subject, body and description are
  replaced (description left out = kept as it was), and the name too, except for a
  system template, whose name never changes. A **new key is created**.
- System keys (`assignment`, `decision`, `reminder`, `returned`, `step_failed`,
  `notification`) are only ever updated, never created.
- Importing again with the same keys is how you revise templates. Choose keys that
  name the form and the email (`tpl_parking_permit_ready`), so they don't collide with
  another form's.

### The body

Plain text, not HTML. JasperFlow wraps it in the University's branded email:

- A blank line starts a new paragraph; single line breaks are kept.
- A paragraph that is just `Label: https://…` pointing into JasperFlow (in practice
  `{{link}}`, `{{requestLink}}`, `{{myFormsLink}}` or `{{myApprovalsLink}}`) becomes a
  green **button** with that label. Keep the label short (48 characters at most); a
  longer one stays as a sentence above an "Open JasperFlow" button. Several such lines
  in one paragraph become a row of buttons. Links to other sites stay ordinary links.
- Answers and comments are put in before this, so `<`, `&` and the like are shown as
  typed, never as markup.
- The subject is one line; an answer with line breaks is flattened into it.
- End with a sign-off for the office that sends it ("Registrar's Office · Manhattan
  University"). Don't add a "do not reply" line; the branded footer already says it.

## Tokens

`{{token}}` is replaced when the email is sent. A token the email doesn't fill renders
**blank**, so check each one against the table for the email it's in.

### Form answers: `{{field.<id>}}`

Any form field's answer, by field id, in every email about a request (all but
`step_failed`):

- choices read as their **label**, several joined with commas; a checkbox with no label
  reads "Yes"; a signature reads "Signed"; a file, its name; dates `YYYY-MM-DD`;
- a table is one line per row, its columns joined with " · " (hidden columns left out),
  and after each row whether it was approved or declined, if an approver decided rows;
- `{{field.<sql_source id>.<COLUMN>}}` is a column of what a data-source element showed
  when the form was submitted (spaces in the column name become `_`).
- **Every** answer is available, including fields hidden from the person the email goes
  to. Don't put a field that is `hideFrom.submitter` into an email to the submitter.

### Links any email can use

| Token | Opens |
|---|---|
| `{{myApprovalsLink}}` | The reader's My Approvals |
| `{{myFormsLink}}` | The reader's My Forms |
| `{{requestLink}}` | The request itself. Only its submitter (and staff) can open it, so use it in emails to the submitter; an approver's way in is `{{link}}`. |

### What each email fills in

| Email (key) | Tokens |
|---|---|
| Task, `assignment` or a step's `emailTemplateKey` | `approverName` `submitterName` `formName` `stepLabel` `dueClause` `link` (My Approvals), and with `emailDecision`: `approveLink` `rejectLink` `chooseLink` |
| Notify step, `notification` or `notify.templateKey` | `submitterName` `formName` `stepLabel` (the notify step's label) `link` (JasperFlow's home page) |
| `reminder` | `approverName` `submitterName` `formName` `stepLabel` `link`, and the decision links as above |
| `decision` | `submitterName` `formName` `statusLower` (`approved` / `rejected`) `commentsClause` `rowDecisionsClause` `link` (My Forms) |
| `returned` | `submitterName` `approverName` `formName` `stepLabel` `commentsClause` `link` (My Forms) |
| `step_failed` | `formName` `workflowName` `stepLabel` `submitterName` `when` `error` `connectionClause` `nextSteps` `testClause` `link` (Workflow Monitor); no form answers |

- `dueClause` is `" (due Mon Dec 21 2026)"`, or empty when the step has no
  `dueInHours`. Write it straight after a word: `…on the "{{stepLabel}}" step{{dueClause}}.`
- `commentsClause` is the approver's note on its own paragraph ("Reviewer note: …",
  or "What to change: …" on a return), or empty. `rowDecisionsClause` lists each row an
  approver decided, or is empty. Put each straight after a sentence, as the system
  templates do.
- With `emailDecision`, the Approve / Reject buttons are added for you, just above the
  paragraph with `{{link}}`. Only place `{{approveLink}}` yourself to control where
  they go; then add the others too.

## Importing a full package

When a request needs custom emails, deliver three files and give the import order:

1. **Admin → Email Templates → Import** → the template file (Workflow Admins and System
   Admins only). It says which templates it will create and which it will update.
2. **Workflow Builder → Import** → the workflow file; fix what it lists, then
   **Publish**. It warns about a step naming a template key the server doesn't have.
3. **Forms → Import** → the form file → **Settings** → attach the published workflow.

Templates come first because a notify step whose template is missing **sends nothing**
(a task email falls back to the standard one).

Validate the templates, then the workflow against them:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/validate-email-template.mjs" <slug>.email-template.jasperflow.json --form <slug>.jasperflow.json
node "${CLAUDE_PLUGIN_ROOT}/scripts/validate-workflow.mjs" <slug>.workflow.jasperflow.json --form <slug>.jasperflow.json --templates <slug>.email-template.jasperflow.json
```

With `--form`, every `{{field.<id>}}` is checked against the form's fields.
