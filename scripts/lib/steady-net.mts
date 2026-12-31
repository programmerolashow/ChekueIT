/**
 * Tests on a weak connection: opens it again when it was never made. The request had not
 * been sent, so nothing can happen twice. Every other error is passed on as it is.
 */
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  for (let n = 1; ; n++) {
    try {
      return await real(input, init);
    } catch (e) {
      const code = ((e as Error).cause as { code?: string } | undefined)?.code ?? '';
      if (n === 4 || !['UND_ERR_CONNECT_TIMEOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) throw e;
      console.log(`     connection not made (${code}), try ${n + 1}`);
    }
  }
}) as typeof fetch;
