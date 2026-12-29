/** Fixed when the extension is built (scripts/build-extension.mjs). A published build only knows chekueit.digital. */
declare const __SERVER__: string;
export const SERVER = __SERVER__;
export const page = (hash: string) => `${SERVER}/#/${hash}`;
