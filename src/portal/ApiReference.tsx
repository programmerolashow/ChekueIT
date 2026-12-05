/** API reference rendered from the OpenAPI spec (the single source of truth). */
import { Badge, cx } from '../components/ui/primitives';
import { openApiSpec, specOperations } from '../shared/openapi';
import { C, CodeTabs, H1, P } from './docs';

type S = Record<string, any>;

function resolve(s: S | undefined): S {
  if (!s) return {};
  if (s.$ref) return resolve(s.$ref.split('/').slice(1).reduce((o: any, k: string) => o?.[k], openApiSpec));
  return s;
}

function typeLabel(s: S): string {
  const r = resolve(s);
  if (s.$ref) return s.$ref.split('/').pop();
  if (r.const !== undefined) return JSON.stringify(r.const);
  if (r.enum) return r.enum.map((e: unknown) => JSON.stringify(e)).join(' | ');
  if (r.oneOf) return r.oneOf.map(typeLabel).join(' | ');
  if (r.allOf) return r.allOf.map(typeLabel).join(' & ');
  const t = Array.isArray(r.type) ? r.type.join(' | ') : r.type ?? 'any';
  if (t === 'array' && r.items) return `${typeLabel(r.items)}[]`;
  return r.format ? `${t} (${r.format})` : t;
}

function Fields({ schema }: { schema: S }) {
  const s = resolve(schema);
  const props = Object.entries((s.properties ?? {}) as Record<string, S>);
  if (!props.length) return <p className="text-[13px] text-ink-muted">{typeLabel(schema)}</p>;
  return (
    <div className="overflow-x-auto border border-line rounded-xl">
      <table className="w-full text-[13px]">
        <tbody>
          {props.map(([name, p]) => {
            const r = resolve(p);
            return (
              <tr key={name} className="border-t border-line first:border-0 align-top">
                <td className="px-3 py-2 whitespace-nowrap">
                  <code className="font-mono text-ink">{name}</code>
                  {s.required?.includes(name) && <span className="ml-1.5 text-[11px] text-risk-critical-ink">required</span>}
                </td>
                <td className="px-3 py-2 font-mono text-[12px] text-ink-faint">{typeLabel(p)}</td>
                <td className="px-3 py-2 text-ink-muted">
                  {r.description}
                  {r.maxLength && <span className="text-ink-faint"> Max {r.maxLength} chars.</span>}
                  {r.default !== undefined && <span className="text-ink-faint"> Default {String(r.default)}.</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const METHOD_TONE: Record<string, string> = {
  GET: 'bg-risk-low-soft text-risk-low-ink',
  POST: 'bg-brand/10 text-brand',
  DELETE: 'bg-risk-critical-soft text-risk-critical-ink',
};

const anchor = (method: string, path: string) => `${method}-${path}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');

function Operation({ method, path, op }: { method: string; path: string; op: S }) {
  const params: S[] = (op.parameters ?? []).map(resolve);
  const body = op.requestBody?.content as Record<string, S> | undefined;
  const base = `${window.location.origin}/api/v1`;
  const jsonExample = body?.['application/json']?.example;
  const okResponse = Object.entries((op.responses ?? {}) as Record<string, S>).find(([c]) => c.startsWith('2'));
  const okExample = okResponse?.[1]?.content?.['application/json']?.example;
  const curl = [
    `curl -X ${method} "${base}${path.replace(/\{id\}/, op.parameters?.some((p: S) => p.$ref?.includes('Webhook')) ? 'whk_…' : 'ver_…')}"`,
    ...(op.security && op.security.length === 0 ? [] : ['  -H "Authorization: Bearer $CHEKUEIT_API_KEY"']),
    ...(jsonExample ? ['  -H "Content-Type: application/json"', `  -d '${JSON.stringify(jsonExample)}'`] : []),
  ].join(' \\\n');

  return (
    <section id={anchor(method, path)} className="py-8 border-t border-line scroll-mt-20">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cx('h-6 px-2 rounded-full text-[11px] font-bold inline-flex items-center', METHOD_TONE[method] ?? 'bg-sunken text-ink')}>{method}</span>
        <code className="font-mono text-[14px] text-ink">/v1{path === '/' ? '' : path}</code>
        {op.deprecated && <Badge tone="elevated">Deprecated</Badge>}
        {op['x-billable'] && <Badge>Counts toward quota</Badge>}
      </div>
      <h3 className="text-[17px] font-semibold text-ink mt-3">{op.summary}</h3>
      {op.description && <P>{op.description}</P>}
      <p className="text-[13px] text-ink-muted">
        {op.security && op.security.length === 0 ? 'No authentication.' : <>Scope: <C>{op['x-required-scope']}</C></>}
      </p>
      {params.length > 0 && (
        <div className="mt-5">
          <h4 className="text-[13px] font-semibold text-ink mb-2">Parameters</h4>
          <div className="overflow-x-auto border border-line rounded-xl">
            <table className="w-full text-[13px]">
              <tbody>
                {params.map((p) => (
                  <tr key={`${p.in}-${p.name}`} className="border-t border-line first:border-0 align-top">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <code className="font-mono text-ink">{p.name}</code>
                      {p.required && <span className="ml-1.5 text-[11px] text-risk-critical-ink">required</span>}
                    </td>
                    <td className="px-3 py-2 text-ink-faint">{p.in}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-ink-faint">{typeLabel(p.schema ?? {})}</td>
                    <td className="px-3 py-2 text-ink-muted">{p.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {body &&
        Object.entries(body).map(([type, media]) => (
          <div key={type} className="mt-5">
            <h4 className="text-[13px] font-semibold text-ink mb-2">
              Body <span className="font-normal text-ink-faint font-mono text-[12px]">{type}</span>
            </h4>
            <Fields schema={media.schema} />
          </div>
        ))}
      <div className="mt-5">
        <h4 className="text-[13px] font-semibold text-ink mb-2">Responses</h4>
        <ul className="text-[13px] space-y-1">
          {Object.entries((op.responses ?? {}) as Record<string, S>).map(([code, r]) => (
            <li key={code} className="flex gap-3">
              <code className="font-mono text-ink w-10 shrink-0">{code}</code>
              <span className="text-ink-muted">{r.description ?? resolve(r).description}</span>
            </li>
          ))}
        </ul>
      </div>
      <CodeTabs samples={{ Request: curl, ...(okExample ? { 'Example response': JSON.stringify(okExample, null, 2) } : {}) }} />
    </section>
  );
}

export function ApiReference() {
  const ops = specOperations();
  const tags = openApiSpec.tags;
  return (
    <div>
      <H1
        lead={
          <>
            Base URL <C>{`${window.location.origin}/api/v1`}</C>. Generated from the{' '}
            <a className="text-brand underline" href="/api/v1/openapi.json">
              OpenAPI 3.1 spec
            </a>
            . Examples are illustrative; real results depend on what is analysed.
          </>
        }
      >
        API reference
      </H1>
      <nav className="grid gap-x-8 gap-y-1 sm:grid-cols-2 text-[13px] mb-6" aria-label="Endpoints">
        {ops.map(({ method, path, op }) => (
          <a key={`${method} ${path}`} href={`#${anchor(method, path)}`} className="flex gap-2 py-0.5 text-ink-muted hover:text-ink">
            <span className="font-mono text-[11px] w-12 shrink-0 text-ink-faint">{method}</span>
            <span className="truncate">{(op as S).summary}</span>
          </a>
        ))}
      </nav>
      {tags.map((t) => {
        const inTag = ops.filter((o) => ((o.op as S).tags ?? []).includes(t.name));
        if (!inTag.length) return null;
        return (
          <div key={t.name} className="mt-6">
            <h2 className="text-lg font-semibold text-ink">{t.name}</h2>
            <p className="text-[13px] text-ink-muted">{t.description}</p>
            {inTag.map((o) => (
              <Operation key={`${o.method} ${o.path}`} {...o} />
            ))}
          </div>
        );
      })}
      <div className="mt-10 border-t border-line pt-8">
        <h2 className="text-lg font-semibold text-ink mb-4">Objects</h2>
        {Object.entries(openApiSpec.components.schemas as Record<string, S>).map(([name, schema]) => (
          <div key={name} id={`schema-${name}`} className="mb-6 scroll-mt-20">
            <h3 className="text-[15px] font-semibold text-ink mb-2 font-mono">{name}</h3>
            <Fields schema={schema} />
          </div>
        ))}
      </div>
    </div>
  );
}
