import { useSyncExternalStore, type ReactElement } from 'react';
import { currentLanguage, subscribeLanguage } from './index';

/** Draws the page again when the language changes. State, forms and the open page stay as they are. */
export function LanguageRoot({ page }: { page: () => ReactElement }) {
  useSyncExternalStore(subscribeLanguage, currentLanguage);
  return page();
}
