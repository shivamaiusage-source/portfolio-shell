/** UTF-8/binary-safe Base64 helpers shared by the Base64 and JWT tools. */

export function bytesToBase64(bytes: Uint8Array, urlSafe = false): string {
  let bin = '';
  const CHUNK = 0x8000; // avoid call-stack limits on large files
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  const b64 = btoa(bin);
  return urlSafe ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64;
}

export function base64ToBytes(input: string): Uint8Array {
  let s = input.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (s.length % 4) s += '='.repeat(4 - (s.length % 4));
  const bin = atob(s); // throws DOMException on invalid characters
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
