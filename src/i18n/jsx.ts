/**
 * Translates text while React elements are made. vite.config.ts points the JSX
 * compiler here, so every page is covered without calling a function per string.
 *
 * Not translated: code, anything in a monospace font, and anything marked
 * translate="no" (what people typed, names, evidence).
 */
import { translateChildren } from './children';
import { activeTranslator } from './active';
import { holdsRtlText, isRtlLine } from './direction';

type Props = Record<string, unknown>;
const TEXT_PROPS = new Set([
  'title', 'placeholder', 'alt', 'label', 'description', 'aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext',
  'hint', 'help', 'error', 'text', 'note', 'message', 'caption', 'subtitle', 'heading', 'confirmLabel', 'cancelLabel', 'emptyText', 'lead', 'body', 'summary',
]);
const RAW = new Set(['code', 'pre', 'kbd', 'samp', 'style', 'script', 'svg', 'path']);
export function translateProps(type: unknown, props: Props): Props {
  const tr = activeTranslator();
  if (!tr || !props || (typeof type === 'string' && RAW.has(type)) || props.translate === 'no') return props;
  // Our own component that draws code: its children must arrive unchanged.
  if (typeof type === 'function' && (type as { showsCode?: boolean }).showsCode) return props;
  if (typeof props.className === 'string' && props.className.includes('font-mono')) return props;
  let next: Props | null = null;
  for (const k in props) {
    const v = props[k];
    let out = v;
    if (k === 'children') out = type === 'textarea' ? v : translateChildren(v, tr); // a text box holds what people typed
    else if (typeof v === 'string' && TEXT_PROPS.has(k)) out = tr.lookup(v) ?? v;
    if (out !== v) (next ??= { ...props })[k] = out;
  }
  if (typeof type === 'string' && holdsRtlText((next ?? props).children)) (next ??= { ...props })['data-rtl'] = '';
  if (typeof type === 'string' && isRtlLine(type, next ?? props)) (next ??= { ...props })['data-rtl'] = 'line';
  return next ?? props;
}
