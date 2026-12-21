#!/usr/bin/env node
/**
 * Validate a .email-template.jasperflow.json file before handing it over.
 *
 * Mirrors the server's import checks (parsePortableTemplates): the envelope,
 * key format, lengths, one-line name and subject, unknown properties,
 * duplicates in a bundle. Adds what only shows once an email goes out: tokens
 * the email won't fill in (they render blank) and, with --form, {{field.<id>}}
 * tokens naming fields that aren't on the form. Exits non-zero on errors;
 * warnings alone exit 0.
 *
 *   node validate-email-template.mjs <file>.email-template.jasperflow.json [more files…] [--form <form>.jasperflow.json]
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const formFile = args.includes('--form') ? args[args.indexOf('--form') + 1] : null;
const files = [...new Set(args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--form'))];
if (files.length === 0) {
  console.error('usage: validate-email-template.mjs <file>.email-template.jasperflow.json [more files…] [--form <form>.jasperflow.json]');
  process.exit(2);
}

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const read = (f) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { console.error(`${f}: not valid JSON: ${e.message}`); process.exit(2); }
};

// ── What the server knows ──────────────────────────────────────────────────
const LIMITS = { name: 100, subject: 300, body: 20000, description: 500 };
const MAX_TEMPLATES = 50;
const CUSTOM_KEY_RE = /^tpl_[a-z0-9_]{1,56}$/;
// Tokens each system email fills in (DEFAULT_TEMPLATES + notifications.service).
const LINKS = ['myApprovalsLink', 'myFormsLink', 'requestLink'];
const DECIDE = ['approveLink', 'rejectLink', 'chooseLink'];
const CONTEXT = {
  assignment: ['approverName', 'submitterName', 'formName', 'stepLabel', 'dueClause', 'link', ...DECIDE],
  reminder: ['approverName', 'submitterName', 'formName', 'stepLabel', 'link', ...DECIDE],
  notification: ['submitterName', 'formName', 'stepLabel', 'link'],
  decision: ['submitterName', 'formName', 'statusLower', 'commentsClause', 'rowDecisionsClause', 'link'],
  returned: ['submitterName', 'approverName', 'formName', 'stepLabel', 'commentsClause', 'link'],
  step_failed: ['formName', 'workflowName', 'stepLabel', 'submitterName', 'when', 'error', 'connectionClause', 'nextSteps', 'testClause', 'link'],
};
const SYSTEM_KEYS = new Set(Object.keys(CONTEXT));
// The server's own list: anything outside it renders blank.
const KNOWN_TOKENS = new Set([
  'formName', 'approverName', 'submitterName', 'stepLabel', 'dueClause', 'link',
  'statusLower', 'commentsClause', ...LINKS, ...Object.values(CONTEXT).flat(),
]);
// A custom template is only ever sent as a task email or by a notify step.
const CUSTOM_CONTEXT = new Set([...CONTEXT.assignment, ...CONTEXT.notification, ...LINKS]);

const TOKEN_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ITEM_KEYS = new Set(['key', 'name', 'description', 'subject', 'body']);
const SINGLE_KEYS = new Set(['schemaVersion', 'kind', ...ITEM_KEYS]);
const BUNDLE_KEYS = new Set(['schemaVersion', 'kind', 'templates']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const keyFromName = (name) => 'tpl_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

// Form fields, when --form is given.
let formFields = null;
if (formFile) {
  const form = read(formFile);
  formFields = new Map();
  for (const p of form.definition?.pages ?? []) for (const f of p.fields ?? []) formFields.set(f.id, f);
}
const NO_ANSWER = new Set(['heading', 'rich_text', 'image', 'divider', 'spacer', 'shape', 'code', 'embed', 'link', 'table', 'chart', 'section']);

const seenKeys = new Map();   // key -> file, across every file given
const seenNames = new Map();  // lowercased name -> key
let count = 0;

for (const file of files) {
  const raw = read(file);
  if (!isObj(raw)) { err(`${file}: the file must be a JSON object.`); continue; }
  if (raw.definition) {
    err(`${file}: this is a ${Array.isArray(raw.definition.nodes) ? 'WORKFLOW' : 'FORM'} file, not an email template.`);
    continue;
  }
  if (raw.schemaVersion !== 1) err(`${file}: "schemaVersion" must be 1 (got ${JSON.stringify(raw.schemaVersion)}).`);
  let items;
  let allowed;
  if (raw.kind === 'emailTemplate') {
    items = [raw];
    allowed = SINGLE_KEYS;
  } else if (raw.kind === 'emailTemplates') {
    allowed = BUNDLE_KEYS;
    if (!Array.isArray(raw.templates)) { err(`${file}: "templates" must be a list.`); continue; }
    items = raw.templates;
    if (items.length === 0) err(`${file}: "templates" is empty.`);
    if (items.length > MAX_TEMPLATES) { err(`${file}: at most ${MAX_TEMPLATES} templates per file (this one has ${items.length}).`); continue; }
  } else {
    err(`${file}: "kind" must be "emailTemplate" (one template) or "emailTemplates" (several).`);
    continue;
  }
  for (const k of Object.keys(raw)) if (!allowed.has(k)) err(`${file}: unknown property "${k}".`);

  items.forEach((item, i) => {
    const where = raw.kind === 'emailTemplates' ? `${file}: template ${i + 1}` : `${file}`;
    if (!isObj(item)) { err(`${where} must be an object.`); return; }
    if (raw.kind === 'emailTemplates') {
      for (const k of Object.keys(item)) if (!ITEM_KEYS.has(k)) err(`${where}: unknown property "${k}".`);
    }
    const before = errors.length;
    const text = (prop, required) => {
      const v = item[prop];
      if (v === undefined || v === null) {
        if (required) err(`${where}: "${prop}" is required.`);
        return undefined;
      }
      if (typeof v !== 'string') { err(`${where}: "${prop}" must be text.`); return undefined; }
      const s = prop === 'body' ? v.replace(/\r\n?/g, '\n') : v.trim();
      if (required && !s.trim()) err(`${where}: "${prop}" is empty.`);
      if (s.length > LIMITS[prop]) err(`${where}: "${prop}" is longer than ${LIMITS[prop]} characters (${s.length}).`);
      if (CONTROL_RE.test(s)) err(`${where}: "${prop}" contains control characters.`);
      if ((prop === 'name' || prop === 'subject') && /[\r\n]/.test(s)) err(`${where}: "${prop}" must be one line.`);
      return s;
    };
    const name = text('name', true);
    const subject = text('subject', true);
    const body = text('body', true);
    text('description', false);

    let key;
    if (item.key !== undefined && item.key !== null) {
      const k = typeof item.key === 'string' ? item.key.trim() : '';
      if (!SYSTEM_KEYS.has(k) && !CUSTOM_KEY_RE.test(k)) {
        err(`${where}: "key" must be a system template's key (${[...SYSTEM_KEYS].join(', ')}) or "tpl_" followed by lowercase letters, digits or _ (at most 60 characters in all).`);
      } else key = k;
    } else if (name) {
      key = keyFromName(name);
      if (!CUSTOM_KEY_RE.test(key)) err(`${where}: a key can't be made from the name "${name}" — add a "key" like "tpl_my_email".`);
      else warn(`${where}: no "key", so it gets "${key}" from its name. Write the key out: workflows find templates by it.`);
    }
    if (errors.length > before || !key || !name || subject === undefined || body === undefined) return;
    count += 1;
    const label = `${where} (${key})`;

    // In one file the server refuses a repeat; across files the later import
    // overwrites the earlier template, or (another key) is refused for its name.
    const prev = seenKeys.get(key);
    if (prev === file) err(`${label}: the key appears more than once in this file.`);
    else if (prev) warn(`${label}: ${prev} has a template with this key too — whichever is imported last wins.`);
    seenKeys.set(key, file);
    const owner = seenNames.get(name.toLowerCase());
    if (owner && (owner.key !== key || owner.file === file)) {
      err(`${label}: the name "${name}" is already used by ${owner.key}${owner.file === file ? ' in this file' : ` in ${owner.file}`} — names must be unique.`);
    }
    seenNames.set(name.toLowerCase(), { key, file });

    const isSystem = SYSTEM_KEYS.has(key);
    if (isSystem) {
      warn(`${label}: this UPDATES the system "${key}" email for every form on the server. Only do that if the user asked for it.`);
    }

    // ── Tokens ─────────────────────────────────────────────────────────────
    const fills = isSystem ? new Set([...CONTEXT[key], ...LINKS]) : CUSTOM_CONTEXT;
    const unknown = new Set();
    const blankHere = new Set();
    const badFields = new Set();
    for (const m of `${subject}\n${body}`.matchAll(TOKEN_RE)) {
      const tok = m[1];
      if (tok.startsWith('field.')) {
        const parts = tok.split('.');
        if (parts.length > 3 || !parts.slice(1).every((p) => /^[A-Za-z0-9_]+$/.test(p))) { unknown.add(tok); continue; }
        if (key === 'step_failed') { blankHere.add(tok); continue; }
        if (formFields) {
          const f = formFields.get(parts[1]);
          if (!f) badFields.add(`${tok} (no field "${parts[1]}" on the form)`);
          else if (parts.length === 3 && f.type !== 'sql_source') badFields.add(`${tok} ("${parts[1]}" isn't a data source, so it has no columns)`);
          else if (parts.length === 2 && (NO_ANSWER.has(f.type) || f.type === 'sql_source')) {
            badFields.add(`${tok} ("${parts[1]}" is a ${f.type}${f.type === 'sql_source' ? '; name a column: {{field.' + parts[1] + '.COLUMN}}' : ', with no answer'})`);
          }
        }
        continue;
      }
      if (!KNOWN_TOKENS.has(tok)) unknown.add(tok);
      else if (!fills.has(tok)) blankHere.add(tok);
    }
    const list = (s) => [...s].map((t) => `{{${t}}}`).join(', ');
    if (unknown.size) warn(`${label}: ${list(unknown)} ${unknown.size === 1 ? "isn't a token" : "aren't tokens"} JasperFlow fills in — blank in the email.`);
    if (blankHere.size) {
      warn(`${label}: ${list(blankHere)} ${blankHere.size === 1 ? "isn't" : "aren't"} filled in ${isSystem ? `the "${key}" email` : 'a task or notify email (the only ways a custom template is sent)'} — blank in the email.`);
    }
    if (badFields.size) err(`${label}: ${[...badFields].join('; ')}.`);

    // Braces that look like a token but aren't one.
    const stray = `${subject}\n${body}`.replace(TOKEN_RE, '').match(/\{\{[^}]*\}\}|\{\{|\}\}/g);
    if (stray) warn(`${label}: ${stray.slice(0, 3).map((s) => `"${s}"`).join(', ')} looks like a token but isn't one (a token is {{name}}, letters, digits, _ and .).`);
    // Plain text, not HTML.
    if (/<\s*(p|br|div|a|b|strong|ul|li|table|span|html)\b[^>]*>/i.test(body)) {
      warn(`${label}: the body looks like HTML. It is plain text — tags are shown as typed. Use blank lines for paragraphs and "Label: {{link}}" for a button.`);
    }
    if (isSystem && key === 'decision' && !body.includes('{{rowDecisionsClause}}')) {
      warn(`${label}: the standard decision email has {{rowDecisionsClause}} (rows an approver decided one by one); without it those decisions aren't listed.`);
    }
  });
}

// ── Report ──────────────────────────────────────────────────────────────────
for (const w of warnings) console.log(`WARN  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
const counts = `${count} template(s) in ${files.length} file(s)${formFields ? `, checked against ${formFile}` : ''}`;
if (errors.length) {
  console.log(`\nFAILED — ${errors.length} error(s), ${warnings.length} warning(s). (${counts})`);
  process.exit(1);
}
console.log(`\nOK — ${counts}, ${warnings.length} warning(s). Ready to import.`);
