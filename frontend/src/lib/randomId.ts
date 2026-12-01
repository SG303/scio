/**
 * Random hex id (16 bytes = 32 characters by default).
 *
 * Not crypto.randomUUID(): it only exists in secure contexts (HTTPS or
 * localhost), and Scio is also opened via plain http://<LAN/Tailscale IP>.
 * crypto.getRandomValues works everywhere.
 */
export function randomId(bytes = 16): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
