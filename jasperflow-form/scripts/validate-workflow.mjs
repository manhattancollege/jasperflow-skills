#!/usr/bin/env node
/**
 * Validate a .workflow.jasperflow.json package before handing it to a builder.
 *
 * Mirrors the app's publish checks (validateWorkflowDefinition) plus what makes
 * a workflow FILE go wrong: database ids that only exist on one server; with
 * --form, conditions or assignments naming form fields that don't exist; with
 * --templates, email template keys that no template file provides.
 * Exits non-zero on errors; warnings alone exit 0.
 *
 *   node validate-workflow.mjs my.workflow.jasperflow.json [--form my.jasperflow.json]
 *        [--templates my.email-template.jasperflow.json [more template files…]]
 */
import { readFileSync } from 'node:fs';

// ── Arguments ───────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
let file = null;
let formFile = null;
const templateFiles = [];
let usingTemplates = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--form') { formFile = args[++i] ?? null; continue; }
  if (a === '--templates') {
    usingTemplates = true;
    while (i + 1 < args.length && !args[i + 1].startsWith('--')) templateFiles.push(args[++i]);
    continue;
  }
  if (!a.startsWith('--') && !file) file = a;
}
if (!file || (usingTemplates && templateFiles.length === 0)) {
  console.error('usage: validate-workflow.mjs <file>.workflow.jasperflow.json [--form <form>.jasperflow.json] [--templates <file>.email-template.jasperflow.json …]');
  process.exit(2);
}

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const read = (f) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { console.error(`${f}: not valid JSON: ${e.message}`); process.exit(2); }
};
const pkg = read(file);

const NODE_TYPES = new Set(['start', 'approval', 'information', 'parallel_split', 'parallel_join',
  'condition', 'auto_action', 'manual_export', 'notify', 'wait', 'end']);
const ASSIGNED = new Set(['approval', 'information', 'manual_export']);
const MODES = new Set(['static_user', 'static_role', 'group', 'form_field', 'banner_advisor', 'banner_supervisor']);
const FALLBACK_MODES = new Set(['static_user', 'static_role', 'banner_advisor']);
const NEEDS_FALLBACK = new Set(['banner_supervisor', 'banner_advisor', 'form_field']);
const OPERATORS = new Set(['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'contains', 'empty', 'not_empty']);
const BRANCHES = new Set(['default', 'true', 'false', 'reject']);
const NOTIFY_TO = new Set(['submitter', 'assignee', 'role', 'user', 'form_field']);
const EMAIL_CODES = new Set(['auto', 'MC', 'MCEM']);
// Keys a node can carry (WorkflowNode in the app). Anything else is ignored there.
const NODE_KEYS = new Set(['id', 'type', 'label', 'position', 'assignment', 'dueInHours', 'escalation',
  'parallelMode', 'condition', 'conditionGroup', 'autoAction', 'manualExport', 'startOptions', 'end',
  'notify', 'wait', 'emailTemplateKey', 'emailDecision', 'declineNotifySubmitter', 'skipForSubmitters']);
// Email templates: the system ones every server has, and the custom key format.
const SYSTEM_TEMPLATE_KEYS = new Set(['assignment', 'decision', 'reminder', 'returned', 'step_failed', 'notification']);
const CUSTOM_KEY_RE = /^tpl_[a-z0-9_]{1,56}$/;
const keyFromName = (name) => 'tpl_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

// ── Envelope ────────────────────────────────────────────────────────────────
if (pkg.schemaVersion !== 1) warn(`schemaVersion should be 1 (got ${JSON.stringify(pkg.schemaVersion)}).`);
if (pkg.kind === 'emailTemplate' || pkg.kind === 'emailTemplates') {
  console.error('This is an EMAIL TEMPLATE file — check it with validate-email-template.mjs.');
  process.exit(1);
}
if (pkg.kind !== 'workflow') warn('Set "kind": "workflow" so each importer can tell the files apart.');
if (!pkg.name) err('Package needs a "name".');
const def = pkg.definition;
if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.edges)) {
  console.error('Package needs a "definition" with "nodes" and "edges" arrays.');
  process.exit(1);
}
if (Array.isArray(def.pages)) err('This looks like a FORM definition — workflows have nodes and edges.');

// Form fields, when --form is given.
let formFields = null;
if (formFile) {
  const form = read(formFile);
  formFields = new Map();
  for (const p of form.definition?.pages ?? []) for (const f of p.fields ?? []) formFields.set(f.id, f);
}
const checkField = (where, id) => {
  if (!formFields || !id) return;
  const f = formFields.get(id);
  if (!f) err(`${where} refers to form field "${id}", which isn't on the form.`);
  return f;
};

// Template keys the given template files provide.
let templateKeys = null;
if (usingTemplates) {
  templateKeys = new Set();
  for (const tf of templateFiles) {
    const t = read(tf);
    const items = t?.kind === 'emailTemplates' ? (Array.isArray(t.templates) ? t.templates : [])
      : t?.kind === 'emailTemplate' ? [t] : null;
    if (!items) { err(`${tf} isn't an email template file ("kind" must be "emailTemplate" or "emailTemplates").`); continue; }
    for (const it of items) {
      const key = typeof it?.key === 'string' && it.key.trim() ? it.key.trim()
        : typeof it?.name === 'string' && it.name.trim() ? keyFromName(it.name.trim()) : null;
      if (key) templateKeys.add(key);
    }
  }
}
const customKeys = new Set();
const checkTemplateKey = (where, key, natural, missingMeans) => {
  if (key === undefined || key === null || key === '') return;
  if (typeof key !== 'string') { err(`${where} template key must be text.`); return; }
  const k = key.trim();
  if (SYSTEM_TEMPLATE_KEYS.has(k)) {
    if (k !== natural) warn(`${where} uses the system "${k}" template, which is written for a different email — its tokens may be blank here.`);
    return;
  }
  if (!CUSTOM_KEY_RE.test(k)) {
    warn(`${where} names template "${k}", but no template can have that key (system keys, or "tpl_" + lowercase letters, digits, _). ${missingMeans}`);
    return;
  }
  customKeys.add(k);
  if (templateKeys && !templateKeys.has(k)) {
    warn(`${where} names template "${k}", which isn't in ${templateFiles.join(', ')}. Unless the server already has it, ${missingMeans.charAt(0).toLowerCase()}${missingMeans.slice(1)}`);
  }
};

// ── Nodes ───────────────────────────────────────────────────────────────────
const ids = new Map();
for (const n of def.nodes) {
  if (!n.id) { err('Every node must have an id.'); continue; }
  if (ids.has(n.id)) err(`Duplicate node id "${n.id}".`);
  ids.set(n.id, n);
}
for (const n of def.nodes) {
  if (!n.id) continue;
  const name = `"${n.label || n.id}"`;
  if (!NODE_TYPES.has(n.type)) err(`Node ${name} has unknown type "${n.type}".`);
  if (!n.label && n.type !== 'start' && n.type !== 'end') warn(`Node "${n.id}" has no label — approvers see the label.`);
  if (!n.position) warn(`Node ${name} has no position — the builder will stack it.`);
  for (const k of Object.keys(n)) {
    if (!NODE_KEYS.has(k)) warn(`Node ${name} has unknown property "${k}" — JasperFlow ignores it (a typo?).`);
  }

  // Non-portable references: ids from one server's database.
  JSON.stringify(n, (k, v) => {
    if ((k === 'userId' || k === 'toUserId') && v) err(`Node ${name} names a person by id (${k}) — use ${k === 'userId' ? 'userEmail' : 'toUserEmail'} instead.`);
    if (k === 'groupId' && v) err(`Node ${name} names a group by id — use "groupName" instead.`);
    if (k === 'connectionId' && v) warn(`Node ${name} carries a connectionId — it's dropped on import; the builder re-chooses it.`);
    return v;
  });

  const a = n.assignment;
  if (ASSIGNED.has(n.type) && !a && n.type !== 'information') err(`Step ${name} has no assignment.`);
  if (a) {
    if (!MODES.has(a.mode)) err(`Step ${name} has unknown assignment mode "${a.mode}".`);
    if (a.mode === 'static_role' && !a.role) err(`Step ${name} assigns to a role but none is set.`);
    if (a.mode === 'static_user' && !a.userEmail) err(`Step ${name} assigns to a person but has no userEmail.`);
    if (a.mode === 'group' && !a.groupName) err(`Step ${name} assigns to a group but has no groupName.`);
    if (a.mode === 'form_field') {
      if (!a.fieldId) err(`Step ${name} assigns to a person named on the form but no fieldId is set.`);
      checkField(`Step ${name}`, a.fieldId);
    }
    if (NEEDS_FALLBACK.has(a.mode) && !a.fallback) {
      warn(`Step ${name} (${a.mode}) has no fallback — if nobody is found, the run stops for an admin.`);
    }
    if (a.fallback) {
      if (!FALLBACK_MODES.has(a.fallback.mode)) err(`Step ${name} fallback mode must be static_role, static_user or banner_advisor (got "${a.fallback.mode}").`);
      if (a.fallback.mode === 'static_role' && !a.fallback.role) err(`Step ${name} falls back to a role but none is set.`);
      if (a.fallback.mode === 'static_user' && !a.fallback.userEmail) err(`Step ${name} falls back to a person but has no userEmail.`);
    }
  }
  if (n.escalation && !(n.escalation.afterHours > 0)) err(`Step ${name} escalation needs afterHours greater than 0.`);

  // Email options on the steps a person works.
  if (n.emailTemplateKey !== undefined) {
    if (!ASSIGNED.has(n.type)) warn(`Node ${name} has emailTemplateKey, which only approval, information and manual_export steps use.`);
    else checkTemplateKey(`Step ${name} emailTemplateKey`, n.emailTemplateKey, 'assignment', 'The standard assignment email is sent instead.');
  }
  if (n.emailDecision !== undefined) {
    if (n.type !== 'approval') warn(`Node ${name} has emailDecision, which only approval steps use.`);
    else if (typeof n.emailDecision !== 'boolean') err(`Step ${name} emailDecision must be true or false.`);
    else if (n.emailDecision && formFields) {
      const needs = [...formFields.values()].filter((f) => f.filledByStep === n.id && f.required).map((f) => f.id);
      if (needs.length) warn(`Step ${name} approves from the email, but its approver must fill in ${needs.join(', ')} first, so the email's Approve opens the request instead.`);
    }
  }
  if (n.skipForSubmitters !== undefined) {
    if (n.type !== 'approval') warn(`Node ${name} has skipForSubmitters, which only approval steps use.`);
    else if (!Array.isArray(n.skipForSubmitters)) err(`Step ${name} skipForSubmitters must be a list of { email, bannerId, name }.`);
    else {
      for (const p of n.skipForSubmitters) {
        const has = (v) => typeof v === 'string' && v.trim() !== '';
        if (!p || typeof p !== 'object' || (!has(p.email) && !has(p.bannerId))) {
          err(`Step ${name} skipForSubmitters has an entry with neither email nor bannerId — it can never match anyone.`);
        }
      }
    }
  }

  if (n.type === 'condition') {
    const tests = n.conditionGroup?.conditions ?? (n.condition ? [n.condition] : []);
    if (tests.length === 0) err(`Condition ${name} has no condition.`);
    if (n.conditionGroup && !['and', 'or'].includes(n.conditionGroup.combinator)) err(`Condition ${name} combinator must be "and" or "or".`);
    for (const c of tests) {
      if (!c.fieldId) err(`Condition ${name} has a test with no fieldId.`);
      if (!OPERATORS.has(c.operator)) {
        err(`Condition ${name} has unknown operator "${c.operator}"${c.operator === 'notEmpty' ? ' — workflows spell it "not_empty"' : ''}.`);
      }
      const f = checkField(`Condition ${name}`, c.fieldId);
      if (f && Array.isArray(f.options) && f.options.length && c.value !== undefined && !['empty', 'not_empty'].includes(c.operator)) {
        const hit = f.options.some((o) => String(o.value) === String(c.value));
        if (!hit) err(`Condition ${name} compares "${c.fieldId}" to "${c.value}", which is not one of its option values.`);
      }
    }
    const out = def.edges.filter((e) => e.source === n.id).map((e) => e.branch);
    if (!out.includes('true') || !out.includes('false')) warn(`Condition ${name} should have both a "true" and a "false" edge.`);
  }
  if (n.type === 'notify') {
    const nt = n.notify;
    if (!nt?.to) err(`Notify ${name} has no recipient (notify.to).`);
    else if (!NOTIFY_TO.has(nt.to)) err(`Notify ${name} has unknown recipient "${nt.to}" (submitter, role, user or form_field).`);
    else if (nt.to === 'assignee') warn(`Notify ${name} sends to "assignee", which a notify step can't resolve, so nobody gets the email.`);
    else if (nt.to === 'role' && !nt.role) err(`Notify ${name} sends to a role but none is set.`);
    else if (nt.to === 'user' && !nt.userEmail) err(`Notify ${name} sends to a person but has no userEmail.`);
    else if (nt.to === 'form_field') {
      if (!nt.fieldId) err(`Notify ${name} sends to a person named on the form, but no fieldId is set.`);
      checkField(`Notify ${name}`, nt.fieldId);
    }
    if (nt?.emailCode !== undefined && !EMAIL_CODES.has(nt.emailCode)) err(`Notify ${name} emailCode must be auto, MC or MCEM.`);
    checkTemplateKey(`Notify ${name} templateKey`, nt?.templateKey, 'notification', 'A notify step whose template is missing SENDS NOTHING.');
  }
  if (n.type === 'wait' && !(n.wait?.hours > 0)) err(`Wait ${name} needs wait.hours greater than 0.`);
  if (n.type === 'parallel_join' && n.parallelMode !== undefined && !['all', 'any'].includes(n.parallelMode)) err(`Join ${name} parallelMode must be "all" or "any".`);
  if (n.type === 'end' && n.end?.outcome !== undefined && !['approved', 'rejected'].includes(n.end.outcome)) err(`End ${name} outcome must be "approved" or "rejected".`);
  if (n.type === 'auto_action') warn(`Action ${name}: Banner writes, procedures and webhooks need a connection and tested SQL — leave them to the builder.`);
}
const starts = def.nodes.filter((n) => n.type === 'start').length;
if (starts !== 1) err(`A workflow needs exactly one start node (found ${starts}).`);
if (!def.nodes.some((n) => n.type === 'end')) err('A workflow needs at least one end node.');

// ── Edges ───────────────────────────────────────────────────────────────────
const edgeIds = new Set();
for (const e of def.edges) {
  if (!e.id) err('Every edge must have an id.');
  else if (edgeIds.has(e.id)) err(`Duplicate edge id "${e.id}".`);
  edgeIds.add(e.id);
  if (!ids.has(e.source)) err(`Edge ${e.id} starts at unknown node "${e.source}".`);
  if (!ids.has(e.target)) err(`Edge ${e.id} ends at unknown node "${e.target}".`);
  if (e.branch && !BRANCHES.has(e.branch)) err(`Edge ${e.id} has unknown branch "${e.branch}".`);
  const src = ids.get(e.source);
  const tgt = ids.get(e.target);
  if (e.branch === 'reject' && src && src.type !== 'approval') err(`Edge ${e.id}: only an approval step can have a "reject" edge.`);
  if (e.branch === 'reject' && tgt?.type === 'end' && tgt.end?.outcome !== 'rejected') {
    err(`"${src?.label || e.source}" routes a decline to "${tgt.label || tgt.id}", which ends as APPROVED — set its end.outcome to "rejected".`);
  }
  if (src?.type === 'approval' && (!e.branch || e.branch === 'default') && tgt?.type === 'end' && tgt.end?.outcome === 'rejected') {
    err(`"${src.label || src.id}" sends an APPROVAL to "${tgt.label || tgt.id}", which ends as rejected — make it a "reject" edge instead.`);
  }
}
for (const n of def.nodes) {
  if (n.type !== 'end' && !def.edges.some((e) => e.source === n.id)) err(`Node "${n.label || n.id}" has no outgoing edge.`);
}

// Custom templates and no --templates: remind to deliver them.
if (customKeys.size && !templateKeys) {
  warn(`Steps use custom email templates (${[...customKeys].join(', ')}). Deliver their .email-template.jasperflow.json and check with --templates <file>.`);
}

// ── Report ──────────────────────────────────────────────────────────────────
for (const w of warnings) console.log(`WARN  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
const checked = [formFields ? formFile : null, templateKeys ? templateFiles.join(', ') : null].filter(Boolean);
const counts = `${def.nodes.length} steps, ${def.edges.length} edges${checked.length ? `, checked against ${checked.join(' and ')}` : ''}`;
if (errors.length) {
  console.log(`\nFAILED — ${errors.length} error(s), ${warnings.length} warning(s). (${counts})`);
  process.exit(1);
}
console.log(`\nOK — ${counts}, ${warnings.length} warning(s). Ready to import.`);
