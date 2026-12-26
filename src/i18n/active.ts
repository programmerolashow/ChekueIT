/**
 * The translator in use. Kept on globalThis because Vite's development server
 * loads the JSX runtime as a separate bundle, with its own copy of this module.
 */
import type { Translator } from './core';

const store = globalThis as { __chekueitTranslator?: Translator | null };
export const activeTranslator = (): Translator | null => store.__chekueitTranslator ?? null;
export const setActiveTranslator = (t: Translator | null): void => {
  store.__chekueitTranslator = t;
};
