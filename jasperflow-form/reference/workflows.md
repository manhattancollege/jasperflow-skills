# JasperFlow workflow reference

A workflow is the approval routing a form follows after it's submitted. It's a separate
file from the form, imported through **Workflow Builder → Import**. Import always
creates an **unpublished draft**: someone reviews it, publishes it, then attaches it to
the form in the form's **Settings**. A form can only be attached to a *published*
workflow.

## The file

Name it `<slug>.workflow.jasperflow.json`:

```json
{
  "schemaVersion": 1,
  "kind": "workflow",
  "name": "Equipment Request Approval",
  "description": "Supervisor, then Finance for anything over $500.",
  "definition": {
    "nodes": [ /* steps */ ],
    "edges": [ /* arrows between steps */ ],
    "settings": {}
  }
}
```

Validate it before handing it over. Pass `--form` with the form it routes, so field
references are checked too, and `--templates` with the email template files it uses:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/validate-workflow.mjs" <slug>.workflow.jasperflow.json \
  --form <slug>.jasperflow.json --templates <slug>.email-template.jasperflow.json
```

## Nodes

Every node has `id` (unique, stable, readable: `supervisor`, `hr_review`), `type`,
`label` (what the builder and approvers see), and `position: {x, y}` on the builder
canvas. Lay steps out top to bottom about 120px apart, and put side branches about
200px left or right.

| `type` | What it does | Key properties |
|---|---|---|
| `start` | Where every run begins. Exactly one. | `startOptions.allowAttachments` (let people attach supporting documents) |
| `approval` | A person approves or declines. | `assignment` (required), `dueInHours`, `escalation`, `declineNotifySubmitter`, `emailTemplateKey`, `emailDecision`, `skipForSubmitters` |
| `information` | A person acknowledges (FYI). Can't decline. | `assignment`, `emailTemplateKey` |
| `manual_export` | A person downloads the PDF / files it to BDM. | `assignment` (required), `manualExport`, `emailTemplateKey` |
| `condition` | Branches on a form answer. | `condition` or `conditionGroup` |
| `parallel_split` / `parallel_join` | Run branches at the same time, then wait. | `parallelMode: "all" \| "any"` on the join |
| `notify` | Sends an email; doesn't wait. | `notify` (below) |
| `wait` | Pauses for a fixed time. | `wait: { hours }` |
| `auto_action` | Writes to Banner, calls a procedure, files to BDM, posts a webhook. | `autoAction` (leave to the builder; see below) |
| `end` | Finishes the run. At least one. | `end: { outcome: "approved" \| "rejected", notifySubmitter }` |

### Assignment (who gets the step)

```json
"assignment": { "mode": "banner_supervisor",
                "fallback": { "mode": "static_role", "role": "WORKFLOW_ADMIN" } }
```

| `mode` | Goes to | Needs |
|---|---|---|
| `banner_supervisor` | The submitter's supervisor, from their Banner job | — |
| `banner_advisor` | The student's advisor in effect this term | `advisorType` (e.g. `"MAJR"`; blank = primary advisor) |
| `form_field` | The person named in a form field (Banner ID or email) | `fieldId` |
| `group` | An approval group: one task, whoever acts first | `groupName` (the group's name) |
| `static_role` | Everyone holding a JasperFlow role | `role` |
| `static_user` | One named person | `userEmail` |

- **Always add a `fallback`** for `banner_supervisor`, `banner_advisor` and `form_field`.
  It's used when nobody can be found (no supervisor on record, an empty field).
  Fallback modes: `static_role`, `static_user` (with `userEmail`), `banner_advisor`
  (with `advisorType`).
- **People are named by email, groups by name.** Never write a `userId`, `toUserId` or
  `groupId`: those are database ids from one server and mean nothing elsewhere. On
  import, JasperFlow looks the email or group name up. Anything it can't find is left
  blank and listed for the builder to re-pick, never guessed.
- A group must already exist under **Admin → Approval Groups**. Say which groups the
  workflow expects in your summary.
- An approver can hand their own step to a coworker in their department from My
  Approvals (for a wrong supervisor in Banner). That needs nothing in the file.

### Approval step options

```json
{ "id": "supervisor", "type": "approval", "label": "Supervisor",
  "assignment": { "mode": "banner_supervisor", "fallback": { "mode": "static_role", "role": "WORKFLOW_ADMIN" } },
  "dueInHours": 72,
  "emailTemplateKey": "tpl_time_off_supervisor",
  "emailDecision": true,
  "skipForSubmitters": [ { "email": "president@example.edu", "name": "University President" } ],
  "escalation": { "afterHours": 120, "toRole": "WORKFLOW_ADMIN" } }
```

- `dueInHours`: when the step is overdue (reminders and escalation count from it).
- `emailTemplateKey`: which email template the "you have a task" email uses, on any
  step a person is assigned (`approval`, `information`, `manual_export`). Absent means
  the standard `assignment` template. A key the server doesn't have also falls back
  to it. See `email-templates.md`.
- `emailDecision: true` (approval steps only): the assignment and reminder emails get
  **Approve** and **Reject** buttons. They open My Approvals on that step behind
  Microsoft sign-in, which asks to confirm (a reject asks for the reason); a link alone
  decides nothing. When the step decides table rows one by one (`rowDecisionsBy` on the
  form), the email lists the rows with **Approve all**, **Reject** and **Choose one by
  one**. If the approver still has a required field to fill in, Approve opens the
  request instead. Good for quick sign-offs like time off.
- `skipForSubmitters` (approval steps only): people whose **own** requests skip this
  step, as if it approved; nobody is assigned, emailed or reminded, and the run records
  it as skipped. Each entry has `email` and/or `bannerId` (either one matching skips)
  and an optional `name` for the builder's list. For the top of a chain, e.g. the
  president's own time off shouldn't go to their supervisor. Only add people the user
  names.
- `escalation`: `{ "afterHours": 48, "toRole": "WORKFLOW_ADMIN" }` or `"toUserEmail"`.
- `declineNotifySubmitter`: see "End steps and declines".

### Notify steps

```json
{ "id": "tell_submitter", "type": "notify", "label": "Tell the submitter",
  "notify": { "to": "submitter", "templateKey": "tpl_equipment_approved" } }
```

| `notify.to` | Emails | Needs |
|---|---|---|
| `submitter` | The person who submitted | — |
| `role` | Every active holder of a JasperFlow role | `role` |
| `user` | One named person | `userEmail` |
| `form_field` | The person a form field names (Banner ID or email), looked up like `form_field` assignment | `fieldId` |

- `templateKey`: the email template to send. Absent means the standard `notification`
  template. **A key the server doesn't have sends nothing**, so import the templates
  first (see `email-templates.md`).
- `emailCode`: which address to prefer, `auto` (by person type), `MC` (student) or
  `MCEM` (employee).
- `to: "assignee"` is accepted but sends nothing from a notify step. Don't use it.
- Only people JasperFlow can find get mail: an outside address typed into a field is
  not sent to. Nobody found is logged; a notify step never holds the route up.
- Test runs email only the person testing.

### Conditions

```json
{ "id": "over_500", "type": "condition", "label": "Over $500?",
  "condition": { "fieldId": "estimated_cost", "operator": "gt", "value": 500 } }
```

Operators: `eq` · `neq` · `gt` · `lt` · `gte` · `lte` · `contains` · `empty` · `not_empty`.
Note **`not_empty`** with an underscore here, unlike the form's `notEmpty`.
`fieldId` is the form field's id; compare against an option's **`value`**.
Several tests: `"conditionGroup": { "combinator": "and" | "or", "conditions": [ … ] }`.
Rows an approver declined (`rowDecisionsBy`) are already gone when a later condition
looks at the table.

### End steps and declines

- `end.outcome` is `"approved"` (the default) or `"rejected"`. A decline must route to
  an end whose outcome is **`rejected`**. Routing it to an approved end records the
  request as approved, and publish refuses that. The mirror image is refused too: an
  approval's ordinary (`default`) edge straight into a `rejected` end.
- `end.notifySubmitter` (default `true`) emails the submitter the final decision with
  the `decision` template. Set it to `false` when a notify step just before the end
  sends its own email, so the submitter isn't told twice.
- An approval with **no** decline edge ends the run as rejected when declined;
  `declineNotifySubmitter` (default `true`) controls that email. Prefer an explicit
  decline edge to a `rejected` end, which is clearer in the builder.

### manual_export

```json
"manualExport": { "instructions": "Download the PDF and file it to BDM.",
                  "allowBdmFiling": true, "bdmEnvironment": "PRODUCTION", "requireBdmFiling": false }
```
The BDM application and index mapping come from the form's BDM settings in the app.

### Leave to the builder

- `auto_action`: Banner writes, procedures and webhooks need a connection, an
  allow-list and tested SQL. Don't write one. Mention in your summary if the process
  needs it (e.g. "write each approved day to GZRTMTY").
  - A table step can **Insert, Update or Delete** rows (JasperFlow v0.106.0). If the
    process removes rows (cancelling a request deletes its days from a custom table),
    say so in your summary and leave it to the builder. In the app, a Delete:
    - names the table with its schema;
    - matches rows on columns that must all have a value;
    - writes nothing;
    - removes at most a set number of rows (default 1). If more rows match, nothing is
      deleted.
  - A Delete needs a DELETE allow-list entry for that one TABLE, even on a connection
    that trusts Oracle grants. It is only for custom tables (e.g. `MANHATTAN.…`), never
    for a Banner-delivered schema (SATURN, GENERAL, …). Changes to Banner's own tables
    go through a DBA-written package (a procedure step) instead.
- `startOptions.allowAttachments`: set it only when the user wants supporting documents.

## Edges

```json
{ "id": "e_sup_hr", "source": "supervisor", "target": "hr_review", "branch": "default" }
```

| `branch` | Use on |
|---|---|
| `default` | Ordinary "next" arrow. |
| `true` / `false` | The two sides of a `condition`. Give a condition both. |
| `reject` | From an `approval`: where a decline goes. |

Every node except an `end` needs at least one outgoing edge.

## Settings

```json
"settings": {
  "enforceDistinctApprovers": false,
  "skipApprovalsUpToSubmitter": false,
  "reminders": { "enabled": true, "everyHours": 24 }
}
```

- `enforceDistinctApprovers`: nobody may approve two steps of one request.
- `skipApprovalsUpToSubmitter`: for a hierarchy (supervisor → director → HR). When the
  submitter is one of the approvers, skip up to and including their own step.
- `reminders`: overdue-step reminders; `enabled: false` turns them off.

Who gets the "workflow stopped on an error" emails is chosen in the Workflow Monitor,
not in the file.

## Steps the form refers to

The form names workflow steps **by node id** in three places:

- `filledByStep`: the approver of that step fills the field in (see `fields.md`).
- `hideFrom.steps`: the field or page is hidden from that step's approver.
- `rowDecisionsBy`: that approval step approves or declines each row of a table.

Import keeps node ids as they are, so the two files line up. Pick the ids once
(`supervisor`, `hr_review`) and use the same strings in both files.

## Emails the workflow sends

| Email | Template key | When |
|---|---|---|
| You have a task | `emailTemplateKey`, else `assignment` | A step is assigned to someone |
| Reminder | `reminder` | A step is overdue |
| Notify step | `notify.templateKey`, else `notification` | A notify step runs |
| Decision | `decision` | The run ends and `end.notifySubmitter` is on |
| Returned | `returned` | An approver returns it for correction |

When the user wants wording of their own, write custom templates and deliver them with
the workflow: `email-templates.md`.
