import { t } from '../i18n';
import { SITE_URL } from '../shared/site';

function put(selector: string, make: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) {
    el = make();
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}
const meta = (key: 'name' | 'property', name: string, value: string) =>
  put(`meta[${key}="${name}"]`, () => {
    const m = document.createElement('meta');
    m.setAttribute(key, name);
    return m;
  }, 'content', value);

/**
 * Title, description and address of a public page, in the language on screen.
 * There is one address per page, whatever its language, so there is no hreflang.
 * `title` and `description` are English texts from the translation files.
 */
export function setPageMeta(page: { title: string; description?: string; path: string; index?: boolean; suffix?: boolean }) {
  const title = page.suffix ? `${t(page.title)} · ChekueIT` : t(page.title);
  document.title = title;
  meta('property', 'og:title', title);
  if (page.description) {
    const description = t(page.description);
    meta('name', 'description', description);
    meta('property', 'og:description', description);
  }
  const url = SITE_URL + page.path;
  meta('property', 'og:url', url);
  put('link[rel="canonical"]', () => {
    const l = document.createElement('link');
    l.setAttribute('rel', 'canonical');
    return l;
  }, 'href', url);
  meta('name', 'robots', page.index === false ? 'noindex' : 'index, follow');
}

/** For the signed-in app, shared reports and pages that do not exist: search engines must not list them. */
export const hideFromSearch = () => meta('name', 'robots', 'noindex, nofollow');
