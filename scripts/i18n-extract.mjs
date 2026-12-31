/**
 * Reads the source code and writes src/i18n/catalog.json: every English text a
 * person can see, by area. Run: npm run i18n:extract
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseAst } from 'rolldown/parseAst';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name).replaceAll('\\', '/')] : []));

/** Prompts are not shown to anyone. */
const AREAS = [
  [/AdminView|components\/admin\/|adminApi|adminRoutes|server\/(settings|plans|admin)|AuditLogs/, 'admin'],
  [/LegalPages/, 'legal'],
  [/shared\/openapi|portal\/docs|publicApi|apiPlatform|components\/developer|IntegrationsView|developerA/, 'developer'],
  [/landing\/|portal\//, 'site'],
  [/emailTemplates/, 'email'],
  // What almost everyone meets: the menu, sign-up, checks and their results, Sentry, history, plans, settings.
  [/src\/App\.tsx|components\/(shell|onboarding|scan|ui|destination|sentry|settings|feedback)\/|components\/(ReportDetail|History|Billing|Settings|StatusBadge|Identity|Bulk|DocumentInt|Dashboard|Home|Community)|components\/community|lib\/(labels|planText|router|useNot|storage|analysisApi|sentryApi|auth|billingApi)|shared\/(destination|onboarding|languages)|server\/(urlAnalyzer|qrPayload|threatIntel|destination|assistant|usage|notifications|onboarding|documentAnalyzer|billing)|LanguagePicker/, 'core'],
  [/server\/|worker\/|shared\/(destination|network|securityC)/, 'results'],
  [/./, 'app'],
];
const SKIP = /src\/(i18n|types\/worker)|languages\.ts|worker-configuration|migrat|server\/intel\/ai\.ts|server\/(link|page)Signals\.ts/; // link and page signs: shown only in Browser Guard, which is in English
const TEXT_ATTRS = /^(title|placeholder|alt|label|description|aria-(label|description|roledescription|valuetext)|hint|help|error|text|note|message|caption|subtitle|heading|confirmLabel|cancelLabel|emptyText|lead|body|summary)$/;
const RAW_TAGS = /^(code|pre|kbd|samp|style|script|C|Code|CodeBlock)$/;
const QUIET_CALLS = /^(console|Error\.captureStackTrace|document\.(querySelector|getElementById|createElement)|localStorage|sessionStorage|new URL|RegExp)/;
const QUIET_PROPS = /^(className|tag|systemInstruction|prompt|schema|id|key|kind|type|code|method|href|url|icon|regex|pattern|env|dedupeKey|enum)$/;
/** These hold a code when they are a text, but may be the name of a group of ordinary texts. */
const GROUP_PROPS = /^(url|id|key|kind|type|code|method|tag|icon)$/;
const PROMPT_NAMES = /SYSTEM|PROMPT|INSTRUCTION|SCHEMA|_SQL/;
const SAMPLE_NAMES = /EXAMPLE|SAMPLE/; // AI samples on the server; in pages they are drawn

const clean = (s) => s.replace(/\s+/g, ' ').trim();
const letters = (s) => (s.replace(/\{\d+\}/g, '').match(/\p{L}/gu) ?? []).length;
function isUiText(s) {
  const bare = s.replace(/\{\d+\}/g, '').trim();
  if (/^(application|text|image|audio|video)\/|^[a-z]{2,8}[_:]\{|^(Bearer|Basic) |^\w+=\{|^[a-z-]+: |no-store|max-age|^[\W\d]*[a-z]{1,3}[\W\d]*$/.test(bare) || /^[a-z_]+[:_]\{\d+\}/.test(s)) return false;
  if (letters(s) < 2 || s.length > 700 || /<\/?[a-z]+[ >]|style=/.test(s)) return false;
  if (/^(https?:|\/|\.|#|data:|[\w.-]+@)/.test(bare) || /^[\w-]+\.[\w.-]+$/.test(bare)) return false;
  if (/\b(SELECT|INSERT INTO|DELETE FROM|UPDATE \w+ SET|WHERE)\b/.test(s)) return false;
  if (/(^|\s)[a-z:-]*(flex|grid|px|py|pt|pb|mt|mb|text|bg|border|rounded|size|gap|min-w|max-w|inline|sr|ease|inset|translate)-[\w[(/.-]+/.test(s) || /[{}<>=;]{2}|=>|\$\{/.test(bare)) return false;
  if (/^[a-z][\w-]*(\s+[a-z][\w-]*:[\w-]+)+$/.test(bare)) return false;
  return / /.test(bare) || /\{\d+\}/.test(s) || /^[A-Z][a-z]+(-[a-z]+)?[.!?…]?$/.test(bare);
}

const hasJsx = (n) => {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some(hasJsx);
  if (n.type === 'JSXElement' || n.type === 'JSXFragment') return true;
  if (/Function/.test(n.type ?? '')) return false;
  return Object.keys(n).some((k) => k !== 'type' && hasJsx(n[k]));
};
const jsxText = (v) => {
  const lines = v.split(/\r?\n/);
  return lines.map((l, i) => l.replace(/\t/g, ' ').replace(i > 0 ? /^ +/ : /^$/, '').replace(i < lines.length - 1 ? / +$/ : /^$/, '')).filter(Boolean).join(' ');
};
const nameOf = (n) => (!n ? '' : n.type === 'JSXIdentifier' || n.type === 'Identifier' ? n.name : n.type === 'MemberExpression' ? `${nameOf(n.object)}.${nameOf(n.property)}` : '');

const found = new Map(); // text -> Set of areas
for (const file of walk('src').filter((f) => !SKIP.test(f))) {
  const area = AREAS.find(([re]) => re.test(file))[1];
  const add = (s) => {
    s = clean(s);
    if (!isUiText(s)) return;
    if (!found.has(s)) found.set(s, new Set());
    found.get(s).add(area);
  };
  /** A text built from parts: literal text, or null for a value. Numbers the values. */
  const addParts = (parts) => {
    // Lines are translated one by one (see tLong), so each has its own numbering.
    // Long templates (HTML, AI prompts) are not split.
    const whole = parts.map((p) => (p === null ? '\uE000' : p)).join('');
    const lines = whole.split(/\n(?!\s)/);
    for (const line of lines.length > 3 ? [whole] : lines) {
      let n = 0;
      add(line.replace(/\uE000/g, () => `{${n++}}`));
    }
  };
  const flat = (n) => {
    if (n.type === 'Literal' && typeof n.value === 'string') return [n.value];
    if (n.type === 'TemplateLiteral') return n.quasis.flatMap((q, i) => [q.value.cooked, ...(i < n.expressions.length ? [null] : [])]);
    if (n.type === 'BinaryExpression' && n.operator === '+') return [...flat(n.left), ...flat(n.right)];
    return [null];
  };
  const visitKids = (kids) => {
    let parts = [];
    for (const k of kids) {
      if (k.type === 'JSXText') {
        const s = jsxText(k.value);
        if (s) parts.push(s);
      } else if (k.type === 'JSXExpressionContainer') {
        if (k.expression.type === 'JSXEmptyExpression') continue;
        if (hasJsx(k.expression)) parts.push(false);
        else parts.push(...flat(k.expression));
      } else parts.push(false);
    }
    while (parts[0] === false) parts.shift();
    while (parts.at(-1) === false) parts.pop();
    if (parts.some((p) => typeof p === 'string')) addParts(parts.map((p) => p || (p === '' ? '' : null)));
  };
  const visit = (n, quiet) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((x) => visit(x, quiet));
    switch (n.type) {
      case 'ImportDeclaration': case 'ExportAllDeclaration': case 'TSTypeAliasDeclaration': case 'TSInterfaceDeclaration': case 'TSTypeAnnotation': case 'TSTypeParameterInstantiation':
        return;
      case 'TaggedTemplateExpression':
        return visit(n.quasi.expressions, quiet);
      case 'VariableDeclarator':
        return visit(n.init, quiet || PROMPT_NAMES.test(nameOf(n.id)) || (!file.endsWith('x') && SAMPLE_NAMES.test(nameOf(n.id))));
      case 'JSXElement': case 'JSXFragment': {
        const tag = nameOf(n.openingElement?.name);
        if (RAW_TAGS.test(tag)) return;
        if (!quiet) visitKids(n.children);
        // Our own components may show any property (eyebrow, tag, intro ...), so none is left out by name.
        const own = /^[A-Z]/.test(tag);
        for (const a of n.openingElement?.attributes ?? []) {
          if (own && !quiet && a.type === 'JSXAttribute' && a.value?.type === 'Literal' && (a.name.name === 'tag' || !QUIET_PROPS.test(a.name.name))) add(a.value.value);
          else visit(a, quiet);
        }
        return n.children.forEach((k) => k.type !== 'JSXText' && visit(k, quiet));
      }
      case 'JSXAttribute': {
        const name = n.name.name;
        if (n.value?.type === 'Literal') {
          if (TEXT_ATTRS.test(name)) add(n.value.value);
          return;
        }
        return visit(n.value, quiet || QUIET_PROPS.test(name));
      }
      case 'Property':
        // The API reference shows the descriptions inside its schemas.
        if (file.endsWith('shared/openapi.ts') && /^(description|summary)$/.test(nameOf(n.key))) return visit(n.value, false);
        if (n.computed) visit(n.key, quiet);
        return visit(n.value, quiet || (QUIET_PROPS.test(nameOf(n.key)) && !(/^(Object|Array)Expression$/.test(n.value?.type) && GROUP_PROPS.test(nameOf(n.key)))));
      case 'CallExpression': case 'NewExpression':
        // str('What this field holds.'): the API reference shows the text.
        if (file.endsWith('shared/openapi.ts')) for (const x of n.arguments) if (x.type === 'Literal' && typeof x.value === 'string') add(x.value);
        return visit(n.arguments, quiet || QUIET_CALLS.test(nameOf(n.callee))) ?? visit(n.callee, quiet);
      case 'BinaryExpression':
        if (n.operator === '+') {
          const parts = flat(n);
          if (parts.some((p) => typeof p === 'string') && !quiet) addParts(parts);
          return visit([n.left, n.right].filter((x) => x.type !== 'Literal'), quiet);
        }
        return visit([n.left, n.right].filter((x) => x.type !== 'Literal'), quiet);
      case 'SwitchCase':
        return visit(n.consequent, quiet);
      case 'TemplateLiteral':
        if (!quiet) addParts(flat(n));
        return visit(n.expressions, quiet);
      case 'Literal':
        if (!quiet && typeof n.value === 'string') add(n.value);
        return;
    }
    for (const k in n) if (k !== 'type') visit(n[k], quiet);
  };
  visit(parseAst(fs.readFileSync(file, 'utf8'), { lang: file.endsWith('x') ? 'tsx' : 'ts', sourceType: 'module' }), false);
}

// Single small words are normally code, so the few that people read are named here.
for (const s of ['Verify Before You Trust', 'Verify before you trust', 'forever', '/ month', '/ year', 'month', 'year']) found.set(s, new Set(['core']));
// Sentences the pages put together from pieces, and names made from codes (lib/labels.ts), so the search above cannot see them.
for (const s of [
  '{0} checks a month, shared by your team', '{0} Sentry messages a month, shared', '{0} API keys', '1 API key', 'Webhooks: {0}', 'of {0}', '{0}: {1}', '{0}/100 · {1}',
  'Low {0}, Moderate {1}, Elevated {2}, High {3}, Critical {4}', 'Organisation Free', 'Pro', 'Ref {0}', 'Try:', 'event', 'events', 'reporter', 'reporters',
  'User login', 'User logout', 'Security alert triggered', 'User settings updated', 'Phone saved', 'Feedback submitted', 'Verify URL', 'Verify QR', 'Verify document',
  'Organisation created', 'Organisation application submitted', 'Organisation application withdrawn', 'Issuer key registered', 'Issuer key retired', 'Issuer key reactivated', 'Issuer key revoked',
  'Issuer profile created', 'Issuer profile deleted', 'Issuer profile submitted', 'Issuer profile updated',
]) if (!found.has(s)) found.set(s, new Set(['core']));
// Labels the search above takes for code.
for (const [s, area] of [
  ['Renewals:', 'legal'], ['Never:', 'legal'], ['required', 'developer'], ['Scope:', 'developer'], ['(required)', 'admin'], ['Keys:', 'admin'], ['Webhooks:', 'admin'],
  ['Sandbox/month:', 'admin'], ['API/minute:', 'admin'], ['indicator', 'admin'], ['by', 'admin'], ['person', 'admin'], ['people', 'admin'], ['answer', 'admin'], ['answers', 'admin'], ['once', 'admin'], ['(internal)', 'admin'], ['live', 'developer'], ['Request', 'developer'], ['Example response', 'developer'], ['test', 'developer'], ['key', 'developer'], ['keys', 'developer'], ['(you)', 'app'], ['{0} / {1} events', 'app'], ['{0}/min per key', 'app'],
  ['{0} set', 'core'], ['Sending...', 'core'], ['. Address checked', 'core'], ['of 0{0}', 'site'],
]) if (!found.has(s)) found.set(s, new Set([area]));
// Plan notes live in the database; these are the ones the migrations put there.
const planSql = fs.readFileSync('migrations/0034_plan_structure.sql', 'utf8');
for (const [, s] of planSql.matchAll(/'(For [a-z][^']*\.)'/g)) found.set(s, new Set(['core']));
const ORDER = ['core', 'app', 'results', 'email', 'site', 'legal', 'developer', 'admin'];
const out = Object.fromEntries(ORDER.map((a) => [a, []]));
for (const [s, areas] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) out[ORDER.find((a) => areas.has(a))].push(s);
fs.writeFileSync('src/i18n/catalog.json', `${JSON.stringify(out, null, 1)}\n`);
for (const a of ORDER) console.log(a.padEnd(10), String(out[a].length).padStart(5), 'texts', String(out[a].join('').length).padStart(7), 'characters');
