#!/usr/bin/env node
/**
 * Validate a .jasperflow.json package before handing it to a form builder.
 *
 * Mirrors the server's import and publish checks (validateDefinitionStructure,
 * the link and lookup-tool rules, the data-source SQL guard) and adds the
 * layout/authoring mistakes that otherwise only show up once the form is open
 * in the builder. Exits non-zero on errors; warnings alone exit 0.
 *
 *   node validate-form.mjs my-form.jasperflow.json [--workflow my.workflow.jasperflow.json]
 *
 * With --workflow, step names used by "filledByStep" / "hideFrom.steps" /
 * "rowDecisionsBy" are checked against that workflow's node ids.
 */
import { readFileSync } from 'node:fs';

const INPUT_TYPES = new Set(['text', 'textarea', 'number', 'date', 'dropdown', 'radio',
  'checkbox', 'file', 'signature', 'repeating_table', 'lookup', 'calculated']);
const CHOICE_TYPES = new Set(['dropdown', 'radio', 'checkbox']);
const KNOWN_TYPES = new Set([...INPUT_TYPES, 'section', 'heading', 'rich_text', 'image',
  'divider', 'spacer', 'shape', 'sql_source', 'code', 'embed', 'link', 'table', 'chart']);
// Field types a query value can be written into (FILLABLE_FIELD_TYPES).
const FILLABLE_TYPES = new Set(['text', 'textarea', 'number', 'date', 'dropdown', 'radio', 'lookup']);
const COLUMN_TYPES = new Set(['text', 'number', 'date', 'dropdown', 'checkbox']);
const EMBED_HOSTS = ['public.tableau.com', 'tableau-prod.manhattan.edu',
  'tableau.manhattan.edu', 'mctableau.manhattan.edu'];
const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'p',
  'br', 'span', 'div', 'a']);
const OPERATORS = new Set(['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'contains', 'empty', 'notEmpty']);
const ACTIONS = new Set(['show', 'hide', 'require', 'unrequire', 'enable', 'disable', 'setValue']);
// Mirrors BANNER_PREFILL_PATHS in the app's form builder. The last five are
// employment paths, read from the employee's current Banner job.
const BANNER_PREFILL_PATHS = ['firstName', 'lastName', 'bannerId', 'email',
  'position', 'jobTitle', 'department', 'departmentCode', 'supervisorName'];
// What the builder lets an id be (FIELD_ID_RE).
const FIELD_ID_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
// Query binds the server fills from who is signed in (IDENTITY_BIND_NAMES).
const IDENTITY_BINDS = new Set(['bannerid', 'banner_id', 'pidm',
  'approverbannerid', 'approver_banner_id', 'approverpidm', 'approver_pidm']);
const PERSON_BINDS = IDENTITY_BINDS; // any of them limits a query to a person
// The data-source guard's block-list (sql-guard.util.ts).
const FORBIDDEN_SQL = ['insert', 'update', 'delete', 'merge', 'upsert', 'drop', 'alter', 'create',
  'truncate', 'rename', 'grant', 'revoke', 'commit', 'rollback', 'savepoint', 'execute', 'exec',
  'call', 'begin', 'declare', 'into', 'dbms_', 'utl_', 'sys_', 'pragma', 'httpuritype', 'dburitype',
  'httpurifactory', 'xmltype', 'getclob', 'getclobval', 'xmlquery', 'xmltable', 'xmlexists', 'xmlcast'];
const FORMULA_FUNCTIONS = new Set(['SUM', 'IF', 'ROUND', 'MIN', 'MAX', 'ABS']);

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const args = process.argv.slice(2);
const wfFile = args.includes('--workflow') ? args[args.indexOf('--workflow') + 1] : null;
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--workflow');
if (!file) {
  console.error('usage: validate-form.mjs <file>.jasperflow.json [--workflow <file>.workflow.jasperflow.json]');
  process.exit(2);
}
// Steps a person works (they can fill fields in / have things hidden from them), by id → type.
let workflowSteps = null;
if (wfFile) {
  try {
    const wf = JSON.parse(readFileSync(wfFile, 'utf8'));
    workflowSteps = new Map((wf.definition?.nodes ?? [])
      .filter((n) => ['approval', 'information', 'manual_export'].includes(n.type)).map((n) => [n.id, n.type]));
  } catch (e) {
    console.error(`${wfFile}: not valid JSON: ${e.message}`);
    process.exit(2);
  }
}
const checkStep = (where, step) => {
  if (typeof step !== 'string' || !step) { err(`${where} names an empty workflow step.`); return; }
  if (workflowSteps && !workflowSteps.has(step)) {
    err(`${where} names workflow step "${step}", which isn't an approval/acknowledgement/export step in ${wfFile}.`);
  }
};
const checkHideFrom = (where, h, isPage) => {
  if (h === undefined) return;
  if (!h || typeof h !== 'object' || Array.isArray(h)) { err(`${where} hideFrom must be an object.`); return; }
  for (const k of Object.keys(h)) {
    if (!['submitter', 'steps', 'always'].includes(k)) err(`${where} hideFrom has unknown key "${k}".`);
  }
  if (h.always && !isPage) warn(`${where} hideFrom.always is meant for pages — on a field, delete the field instead.`);
  if (h.steps !== undefined && !Array.isArray(h.steps)) err(`${where} hideFrom.steps must be an array of step ids.`);
  for (const st of h.steps ?? []) checkStep(`${where} hideFrom.steps`, st);
};

let pkg;
try {
  pkg = JSON.parse(readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`Not valid JSON: ${e.message}`);
  process.exit(2);
}

// ── Envelope ────────────────────────────────────────────────────────────────
if (pkg.kind === 'workflow' || Array.isArray(pkg.definition?.nodes)) {
  console.error('This is a WORKFLOW file — check it with validate-workflow.mjs.');
  process.exit(1);
}
if (pkg.kind === 'emailTemplate' || pkg.kind === 'emailTemplates') {
  console.error('This is an EMAIL TEMPLATE file — check it with validate-email-template.mjs.');
  process.exit(1);
}
if (pkg.schemaVersion !== 1) warn(`schemaVersion should be 1 (got ${JSON.stringify(pkg.schemaVersion)}).`);
if (!pkg.name || typeof pkg.name !== 'string') err('Package needs a "name".');
const def = pkg.definition;
if (!def || typeof def !== 'object') {
  console.error('Package needs a "definition" object.');
  process.exit(1);
}
if (!def.title) warn('definition.title is empty — the form will show no title.');
if (!Array.isArray(def.pages) || def.pages.length === 0) err('A form must have at least one page.');

// ── Pages & fields ──────────────────────────────────────────────────────────
const ids = new Map();          // id -> field
const allFields = [];
const pageRules = [];           // checked once every field id is known
for (const [pi, page] of (def.pages ?? []).entries()) {
  if (!page.id) err(`Page ${pi + 1} must have an id.`);
  if (!Array.isArray(page.fields)) { err(`Page "${page.id ?? pi + 1}" must have a fields array.`); continue; }
  checkHideFrom(`Page "${page.id}"`, page.hideFrom, true);
  const pageFieldIds = new Set((page.fields ?? []).map((f) => f.id));
  for (const r of page.conditionalLogic ?? []) {
    if (!['show', 'hide'].includes(r.action)) err(`Page "${page.id}" rule action must be show or hide (got "${r.action}").`);
    if (!OPERATORS.has(r.operator)) err(`Page "${page.id}" rule has unknown operator "${r.operator}".`);
    if (pageFieldIds.has(r.sourceFieldId)) {
      err(`Page "${page.id}" rule watches "${r.sourceFieldId}", a field on the same page — once hidden it could never come back.`);
    }
    pageRules.push({ page: page.id, rule: r });
  }
  const cw = page.canvas?.width ?? 800;
  if (!page.canvas) warn(`Page "${page.id}" has no canvas — defaulting to 800x1000.`);

  const boxes = [];
  for (const f of page.fields) {
    allFields.push(f);
    if (!f.id) { err('Every field must have an id.'); continue; }
    if (ids.has(f.id)) err(`Duplicate field id "${f.id}".`);
    ids.set(f.id, f);
    if (!FIELD_ID_RE.test(f.id)) {
      warn(`Field id "${f.id}" isn't letters, digits and _ starting with a letter (64 at most) — the builder won't let it be renamed to that, and a query bind or {{field.…}} token can't name it.`);
    }

    if (!KNOWN_TYPES.has(f.type)) err(`Field "${f.id}" has unknown type "${f.type}".`);
    if (INPUT_TYPES.has(f.type) && !f.label) err(`Field "${f.id}" is an input and must have a label.`);

    // Position / layout
    const p = f.position;
    if (!p) {
      warn(`Field "${f.id}" has no position — it falls back to legacy stacked layout.`);
    } else {
      for (const k of ['x', 'y', 'w', 'h']) {
        if (typeof p[k] !== 'number') err(`Field "${f.id}" position.${k} must be a number.`);
      }
      if (typeof p.x === 'number' && typeof p.w === 'number' && p.x + p.w > cw) {
        err(`Field "${f.id}" runs past the canvas (x ${p.x} + w ${p.w} > ${cw}).`);
      }
      if (p.x < 0 || p.y < 0) err(`Field "${f.id}" has a negative position.`);
      boxes.push({ id: f.id, ...p });
    }

    // Choice options
    if (CHOICE_TYPES.has(f.type)) {
      const opts = f.options ?? [];
      if (!f.optionsSource && opts.length === 0) err(`Choice field "${f.id}" has no options.`);
      checkOptions(`Field "${f.id}"`, opts);
    }

    // Embed allowlist
    if (f.type === 'embed') {
      const url = f.embed?.url ?? '';
      const ok = /^https:\/\//i.test(url) && EMBED_HOSTS.some((h) => {
        const authority = url.slice(8).split(/[/?#]/)[0];
        const host = authority.slice(authority.lastIndexOf('@') + 1).split(':')[0].toLowerCase();
        return host === h;
      });
      if (!ok) err(`Embed "${f.id}" must be https on an allowlisted host (${EMBED_HOSTS.join(', ')}).`);
    }

    // Link element: http(s), and no answer in the site name (linkUrlProblem).
    if (f.type === 'link') {
      const url = (f.link?.url ?? '').trim();
      const m = /^https?:\/\/([^/?#]*)/i.exec(url);
      if (!url) err(`Link "${f.label || f.id}": type the link's URL (link.url).`);
      else if (!m) err(`Link "${f.label || f.id}": the URL must start with https:// (or http://).`);
      else if (!m[1] || m[1].includes('{{')) err(`Link "${f.label || f.id}": the site name can't come from an answer — put {{fields}} after it.`);
      if (!f.label && !f.link?.text) warn(`Link "${f.id}" has no label or link.text — it has nothing to say.`);
    }

    // SQL source shouldn't carry a connection
    if (f.type === 'sql_source' && f.sql?.connectionId) {
      warn(`Field "${f.id}" carries sql.connectionId — it is stripped on import; the builder picks the data source.`);
    }
    if (f.type === 'sql_source' && !f.sql?.sql) warn(`Data source "${f.id}" has no query (sql.sql) — the builder must write one.`);

    // Who fills it in / who it's hidden from
    if (f.filledByStep !== undefined) {
      if (!INPUT_TYPES.has(f.type) || f.type === 'calculated') err(`Field "${f.id}" has filledByStep, but only input fields can be filled in.`);
      checkStep(`Field "${f.id}" filledByStep`, f.filledByStep);
      if (f.bannerPrefillPath) warn(`Field "${f.id}" is filled in by an approver AND auto-filled from Banner — pick one.`);
    }
    checkHideFrom(`Field "${f.id}"`, f.hideFrom, false);
    if (f.filledByStep && (f.hideFrom?.steps ?? []).includes(f.filledByStep) && !f.fillFrom) {
      err(`Field "${f.id}" is filled in by step "${f.filledByStep}" but hidden from it (only a field that fills from a query — fillFrom — can be).`);
    }

    // Per-row decisions
    if (f.rowDecisionsBy !== undefined) {
      if (f.type !== 'repeating_table') err(`Field "${f.id}" has rowDecisionsBy, which only a repeating_table can have.`);
      else if (f.filledByStep) warn(`Table "${f.id}" is filled in by an approver AND has its rows decided by one — the builder offers one or the other.`);
      checkStep(`Table "${f.id}" rowDecisionsBy`, f.rowDecisionsBy);
      if (workflowSteps?.has(f.rowDecisionsBy) && workflowSteps.get(f.rowDecisionsBy) !== 'approval') {
        warn(`Table "${f.id}" rowDecisionsBy names "${f.rowDecisionsBy}", a ${workflowSteps.get(f.rowDecisionsBy)} step — only an approval step approves or declines.`);
      }
    }

    // Rich text / help text HTML
    for (const [key, html] of [['content', f.content], ['helpText', f.helpText]]) {
      if (typeof html !== 'string' || !html.includes('<')) continue;
      for (const m of html.matchAll(/<\s*\/?\s*([a-zA-Z][a-zA-Z0-9]*)/g)) {
        if (!ALLOWED_TAGS.has(m[1].toLowerCase())) {
          warn(`Field "${f.id}" ${key} uses <${m[1]}>, which is stripped on render.`);
        }
      }
      for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']?([^"'\s>]*)/gi)) {
        if (!/^(https?:|mailto:)/i.test(m[1])) warn(`Field "${f.id}" ${key} has a link to "${m[1]}" — only http(s) and mailto links are kept.`);
      }
      if (/<ol\b[^>]*>\s*<li\b[^>]*>\s*\d{1,3}[.)]\s/i.test(html)) {
        warn(`Field "${f.id}" ${key} types numbers inside an <ol> — let the list number itself (typed numbers turn it into plain lines).`);
      }
    }

    // Banner prefill
    if (f.bannerPrefillPath && !BANNER_PREFILL_PATHS.includes(f.bannerPrefillPath)) {
      warn(`Field "${f.id}" bannerPrefillPath "${f.bannerPrefillPath}" is not a known Banner path.`);
    }
    if (f.bannerEmailCode && !['auto', 'MC', 'MCEM'].includes(f.bannerEmailCode)) {
      err(`Field "${f.id}" bannerEmailCode must be auto, MC, or MCEM.`);
    }
  }

  // Overlap detection — fields that overlap on BOTH axes and aren't a side-by-side row.
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const xOverlap = a.x < b.x + b.w && b.x < a.x + a.w;
      const yOverlap = a.y < b.y + b.h && b.y < a.y + a.h;
      if (xOverlap && yOverlap) {
        warn(`Fields "${a.id}" and "${b.id}" overlap — they will be treated as one row and may collide.`);
      }
    }
  }
}

function checkOptions(where, opts) {
  const seen = new Set();
  for (const o of opts) {
    if (!o || typeof o.value !== 'string' || o.value === '') err(`${where} has an option with no value.`);
    else if (seen.has(o.value)) err(`${where} has duplicate option value "${o.value}".`);
    else seen.add(o.value);
    if (!o?.label) warn(`${where} has an option with no label.`);
    if (/^option_\d+$/.test(o?.value ?? '')) {
      warn(`${where} option "${o.label}" uses placeholder value "${o.value}" — prefer a meaningful value.`);
    }
  }
}

// ── Cross-references (every field id is known now) ──────────────────────────
const byLower = new Map([...ids.keys()].map((id) => [id.toLowerCase(), ids.get(id)]));
const isQueryFedChoice = (f) => (f?.type === 'dropdown' || f?.type === 'radio')
  && (ids.get(f.optionsSource?.sourceElementId)?.type === 'sql_source' || !!f.optionsSource?.sql?.sql);
const isFilledFromQuery = (f) => !!f?.fillFrom?.sourceId && !!f.fillFrom.column && f.fillFrom.sourceId !== f.id
  && (ids.get(f.fillFrom.sourceId)?.type === 'sql_source' || isQueryFedChoice(ids.get(f.fillFrom.sourceId)));

for (const f of allFields) {
  if (!f?.id) continue;
  // fillFrom
  if (f.fillFrom !== undefined) {
    const src = ids.get(f.fillFrom?.sourceId);
    if (!FILLABLE_TYPES.has(f.type)) err(`Field "${f.id}" has fillFrom, but a ${f.type} can't be filled from a query (text, textarea, number, date, dropdown, radio or lookup).`);
    if (!f.fillFrom?.column) err(`Field "${f.id}" fillFrom needs a column.`);
    if (!src) err(`Field "${f.id}" fills from "${f.fillFrom?.sourceId}", which isn't on the form.`);
    else if (src.id === f.id) err(`Field "${f.id}" fills from itself.`);
    else if (src.type !== 'sql_source' && !isQueryFedChoice(src)) {
      err(`Field "${f.id}" fills from "${src.id}", which is neither a data source (sql_source) nor a dropdown/radio fed by a query.`);
    }
  }
  // optionsSource / viz
  if (f.optionsSource?.sourceElementId && ids.get(f.optionsSource.sourceElementId)?.type !== 'sql_source') {
    err(`Field "${f.id}" takes its options from "${f.optionsSource.sourceElementId}", which isn't a data source (sql_source) on the form.`);
  }
  if (f.optionsSource && !f.optionsSource.sourceElementId && !f.optionsSource.sql?.sql) {
    err(`Field "${f.id}" has an optionsSource with neither sourceElementId nor its own sql.`);
  }
  if ((f.type === 'table' || f.type === 'chart') && f.viz?.sourceElementId && ids.get(f.viz.sourceElementId)?.type !== 'sql_source') {
    err(`${f.type} "${f.id}" reads from "${f.viz.sourceElementId}", which isn't a data source (sql_source) on the form.`);
  }
  // Link tokens
  if (f.type === 'link') {
    for (const m of (f.link?.url ?? '').matchAll(/\{\{\s*(?:field\.)?([\w-]+)\s*\}\}/g)) {
      if (!ids.has(m[1])) err(`Link "${f.label || f.id}" uses {{${m[1]}}}, which isn't a field on the form.`);
    }
  }
  // Tables
  if (f.type === 'repeating_table') checkTable(f);
  // Queries
  if (f.type === 'sql_source' && typeof f.sql?.sql === 'string') checkSql(f, f.sql.sql);
  if (typeof f.optionsSource?.sql?.sql === 'string') checkSql(f, f.optionsSource.sql.sql);
}

function checkTable(t) {
  const cols = Array.isArray(t.columns) ? t.columns : [];
  if (cols.length === 0) err(`Table "${t.id}" has no columns.`);
  const byId = new Map();
  for (const c of cols) {
    if (!c?.id) { err(`Table "${t.id}" has a column with no id.`); continue; }
    if (byId.has(c.id)) err(`Table "${t.id}" has two columns with id "${c.id}".`);
    byId.set(c.id, c);
    if (!c.label) warn(`Table "${t.id}" column "${c.id}" has no label.`);
    if (!COLUMN_TYPES.has(c.type)) err(`Table "${t.id}" column "${c.id}" has unknown type "${c.type}" (text, number, date, dropdown, checkbox).`);
    if (c.type === 'dropdown') {
      if (!Array.isArray(c.options) || c.options.length === 0) err(`Table "${t.id}" dropdown column "${c.id}" has no options.`);
      else checkOptions(`Table "${t.id}" column "${c.id}"`, c.options);
    }
    if (c.total && c.type !== 'number') warn(`Table "${t.id}" column "${c.id}" has total, which only number columns use.`);
    if (c.fromColumn && !t.rowsFrom) warn(`Table "${t.id}" column "${c.id}" has fromColumn, but the table has no rowsFrom — nothing fills it.`);
    if (c.hidden && c.required) warn(`Table "${t.id}" column "${c.id}" is hidden AND required — nobody can fill it in (it isn't checked).`);
  }
  if (t.rowsFrom !== undefined) {
    const src = ids.get(t.rowsFrom?.sourceId);
    if (!src || src.type !== 'sql_source') err(`Table "${t.id}" rowsFrom names "${t.rowsFrom?.sourceId}", which isn't a data source (sql_source) on the form.`);
    if (!cols.some((c) => c.fromColumn)) warn(`Table "${t.id}" fills its rows from a query but no column has fromColumn — every row would be blank.`);
  }
  for (const c of cols) {
    const cfg = c?.countDays;
    if (!cfg) continue;
    const where = `Table "${t.id}" column "${c.id}" countDays`;
    if (c.type !== 'number') err(`${where}: only a number column can count days.`);
    const need = (key, type, required) => {
      const v = cfg[key];
      if (v === undefined || v === null || v === '') { if (required) err(`${where} needs ${key}.`); return null; }
      const col = byId.get(v);
      if (!col) { err(`${where}.${key} names "${v}", which isn't a column of this table.`); return null; }
      if (col.type !== type) err(`${where}.${key} names "${v}", a ${col.type} column — it must be a ${type} column.`);
      return col;
    };
    need('startColumn', 'date', true);
    need('endColumn', 'date', false);
    need('portionColumn', 'dropdown', false);
    const by = need('byColumn', 'dropdown', false);
    if (cfg.notInTotal !== undefined) {
      if (!Array.isArray(cfg.notInTotal)) err(`${where}.notInTotal must be a list of ${cfg.byColumn ? `"${cfg.byColumn}"` : 'byColumn'} values.`);
      else if (!by) err(`${where}.notInTotal needs a byColumn to say which rows are which type.`);
      else for (const v of cfg.notInTotal) {
        if (!(by.options ?? []).some((o) => String(o.value) === String(v))) err(`${where}.notInTotal has "${v}", which isn't one of "${by.id}"'s option values.`);
      }
    }
    if (cfg.fiscalYearStart !== undefined && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(cfg.fiscalYearStart))) {
      err(`${where}.fiscalYearStart must be "MM-DD", e.g. "07-01".`);
    }
  }
}

// Mask quoted text the way the data-source guard reads a query: string
// literals' contents always; quoted identifiers' too when `names` is false.
function maskSql(sql, names) {
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === "'" && sql[j + 1] === "'") { j++; continue; }
        if (sql[j] === "'") break;
      }
      out += "'" + ' '.repeat(Math.max(0, Math.min(j, sql.length) - i - 1)) + (j < sql.length ? "'" : '');
      i = j;
    } else if (ch === '"' && !names) {
      const j = sql.indexOf('"', i + 1);
      const end = j === -1 ? sql.length : j;
      out += '"' + ' '.repeat(end - i - 1) + (j === -1 ? '' : '"');
      i = end;
    } else out += ch;
  }
  return out;
}

function checkSql(f, raw) {
  const where = `Field "${f.id}" query`;
  const sql = raw.trim().replace(/;\s*$/, '');
  if (!sql) { err(`${where} is empty.`); return; }
  if (sql.length > 16000) err(`${where} is longer than 16,000 characters.`);
  if (/(^|[^\w'])([qQ]|[eE]|[uU]&)'/.test(sql.replace(/'(?:[^']|'')*'/g, "''"))) err(`${where}: only ordinary '…' quotes are allowed (not q'…', E'…' or U&'…').`);
  const masked = maskSql(sql, false);
  const names = maskSql(sql, true);
  if (masked.includes(';')) err(`${where}: only a single statement is allowed (no ";").`);
  if (masked.includes('--') || masked.includes('/*')) err(`${where}: comments are not allowed.`);
  if (masked.includes('@')) err(`${where}: "@" (database links) is not allowed; use binds for values.`);
  if (!/^[\s(]*(select|with)\b/i.test(masked)) err(`${where}: only SELECT (or WITH … SELECT) queries are allowed.`);
  for (const kw of FORBIDDEN_SQL) {
    const re = kw.endsWith('_') ? new RegExp(`\\b${kw}`, 'i') : new RegExp(`\\b${kw}\\b`, 'i');
    if (re.test(names)) err(`${where} uses "${kw}", which data-source queries can't (single read-only SELECT only).`);
  }
  const words = (w) => (masked.toLowerCase().match(new RegExp(`\\b${w}\\b`, 'g')) ?? []).length;
  if (words('end') > words('case')) err(`${where}: END is only allowed to close a CASE.`);
  if (/:(?![a-zA-Z])/.test(masked)) err(`${where}: only named binds (:name) are allowed.`);

  // Binds: who is signed in, or an answer on this form.
  const binds = [...new Set([...masked.matchAll(/:([a-zA-Z][a-zA-Z0-9_]*)/g)].map((m) => m[1]))];
  const personScoped = binds.some((b) => PERSON_BINDS.has(b.toLowerCase()));
  for (const b of binds) {
    if (IDENTITY_BINDS.has(b.toLowerCase())) continue;
    const target = byLower.get(b.toLowerCase());
    if (!target) {
      err(`${where} uses :${b}, which JasperFlow can't fill — use :bannerId / :pidm (the submitter), :approverBannerId / :approverPidm (the step's approver), or a field's id for its answer.`);
      continue;
    }
    if (target.id === f.id) err(`${where} binds :${b}, its own answer.`);
    // Lookup-tool rule (lookupToolProblems): publish refuses a typed answer
    // bound into a query that isn't also limited to the person.
    const typed = !CHOICE_TYPES.has(target.type);
    if (typed && !personScoped && !isFilledFromQuery(target)) {
      err(`${where} uses :${b}, which the person types in, and isn't limited to them (:pidm / :bannerId) — anyone could look up any record. Publish refuses it: feed :${b} from a dropdown, or also filter on :pidm or :bannerId.`);
    }
  }
}

// ── Conditional logic ───────────────────────────────────────────────────────
for (const f of allFields) {
  for (const r of f.conditionalLogic ?? []) {
    if (!r.sourceFieldId) { err(`Field "${f.id}" has a rule with no sourceFieldId.`); continue; }
    const src = ids.get(r.sourceFieldId);
    if (!src) { err(`Field "${f.id}" has a rule pointing at unknown field "${r.sourceFieldId}".`); continue; }
    if (r.sourceFieldId === f.id && !r.targetFieldId) warn(`Field "${f.id}" has a rule sourced from itself.`);
    if (!OPERATORS.has(r.operator)) err(`Field "${f.id}" rule has unknown operator "${r.operator}".`);
    if (!ACTIONS.has(r.action)) err(`Field "${f.id}" rule has unknown action "${r.action}".`);
    if (r.targetFieldId && !ids.has(r.targetFieldId)) {
      err(`Field "${f.id}" rule targets unknown field "${r.targetFieldId}".`);
    }
    const needsValue = r.operator !== 'empty' && r.operator !== 'notEmpty';
    if (needsValue && (r.value === undefined || r.value === null || r.value === '')) {
      // The engine ignores half-configured rules, so this is cruft rather than a
      // failure — but it is almost always a rule someone started and abandoned.
      warn(`Field "${f.id}" has an unfinished rule ("${r.operator}" with no value) — it is ignored; delete it.`);
      continue;
    }
    // Value should resolve to one of the source's options.
    if (needsValue && CHOICE_TYPES.has(src.type) && Array.isArray(src.options) && src.options.length) {
      const hit = src.options.some((o) => String(o.value) === String(r.value) || String(o.label) === String(r.value));
      if (!hit) {
        err(`Field "${f.id}" rule compares "${r.sourceFieldId}" to "${r.value}", which is not one of its options.`);
      }
    }
    if (src.type === 'checkbox' && r.operator === 'eq') {
      warn(`Field "${f.id}" uses "eq" against multi-select "${r.sourceFieldId}" — "contains" is the right operator.`);
    }
  }
}

for (const { page, rule } of pageRules) {
  if (!ids.has(rule.sourceFieldId)) err(`Page "${page}" rule points at unknown field "${rule.sourceFieldId}".`);
}

// ── Calculated fields ───────────────────────────────────────────────────────
for (const c of def.calculatedFields ?? []) {
  if (!c.id) err('Every calculated field must have an id.');
  if (!c.formula) { err(`Calculated field "${c.id}" must have a formula.`); continue; }
  const formula = String(c.formula);
  if (/[^\w\s.+\-*/(),]/.test(formula)) {
    err(`Calculated field "${c.id}" formula uses ${JSON.stringify(formula.match(/[^\w\s.+\-*/(),]/)[0])} — only numbers, field ids, + - * / ( ) and SUM, IF, ROUND, MIN, MAX, ABS.`);
  }
  for (const m of formula.matchAll(/([A-Za-z_]\w*)\s*(\()?/g)) {
    if (m[2]) {
      if (!FORMULA_FUNCTIONS.has(m[1].toUpperCase())) err(`Calculated field "${c.id}" calls ${m[1]}(), which isn't a formula function (SUM, IF, ROUND, MIN, MAX, ABS).`);
    } else if (!ids.has(m[1]) && !(def.calculatedFields ?? []).some((x) => x.id === m[1])) {
      warn(`Calculated field "${c.id}" formula refers to "${m[1]}", which isn't a field on the form (it counts as 0).`);
    }
  }
}
for (const f of allFields) {
  if (f.type === 'calculated' && f.calculatedFieldId &&
      !(def.calculatedFields ?? []).some((c) => c.id === f.calculatedFieldId)) {
    err(`Field "${f.id}" references missing calculated field "${f.calculatedFieldId}".`);
  }
}

// ── Settings ────────────────────────────────────────────────────────────────
const cal = def.settings?.calendar;
if (cal) {
  const t = ids.get(cal.tableFieldId);
  if (!t || t.type !== 'repeating_table') err(`settings.calendar.tableFieldId "${cal.tableFieldId}" isn't a repeating_table on the form.`);
  else {
    const cols = new Map((t.columns ?? []).map((c) => [c.id, c]));
    for (const [key, type] of [['startColumn', 'date'], ['endColumn', 'date'], ['typeColumn', 'dropdown'], ['portionColumn', 'dropdown']]) {
      const v = cal[key];
      if (!v) { if (key === 'startColumn') err('settings.calendar needs a startColumn.'); continue; }
      const col = cols.get(v);
      if (!col) err(`settings.calendar.${key} "${v}" isn't a column of "${t.id}".`);
      else if (col.type !== type) warn(`settings.calendar.${key} "${v}" is a ${col.type} column; a ${type} column is expected.`);
    }
  }
}

// ── Report ──────────────────────────────────────────────────────────────────
for (const w of warnings) console.log(`WARN  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
const counts = `${ids.size} fields, ${(def.pages ?? []).length} page(s)`;
if (errors.length) {
  console.log(`\nFAILED — ${errors.length} error(s), ${warnings.length} warning(s). (${counts})`);
  process.exit(1);
}
console.log(`\nOK — ${counts}, ${warnings.length} warning(s). Ready to import.`);
