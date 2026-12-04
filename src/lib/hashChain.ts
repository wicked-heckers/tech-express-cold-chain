import type { AuditHashEntry } from '../api/types';

const GENESIS_HASH = '0'.repeat(64);
const HEX_64_PATTERN = /^[0-9a-f]{64}$/;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
];

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function encodeUtf8(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const encoded = unescape(encodeURIComponent(input));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) {
    bytes[i] = encoded.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Pure-JS FIPS 180-4 SHA-256 fallback for insecure HTTP or test contexts
 * where `globalThis.crypto.subtle` is unavailable.
 */
function sha256FallbackHex(payload: string): string {
  const bytes = encodeUtf8(payload);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const h = [...SHA256_INIT];
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return h.map((word) => word.toString(16).padStart(8, '0')).join('');
}

/**
 * Formats a Date into canonical `YYYY-MM-DD HH:mm IST` using the +05:30 offset.
 */
export function formatIstTimestamp(date: Date = new Date()): string {
  const istMs = date.getTime() + 330 * 60_000;
  const ist = new Date(istMs);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const hours = String(ist.getUTCHours()).padStart(2, '0');
  const minutes = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes} IST`;
}

/**
 * Computes a lowercase 64-character SHA-256 hex digest using Web Crypto when
 * available, falling back deterministically to pure-JS SHA-256 otherwise.
 */
export async function computeSha256Hex(payload: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const encoded = encodeUtf8(payload);
      const buffer = encoded.buffer.slice(
        encoded.byteOffset,
        encoded.byteOffset + encoded.byteLength,
      ) as ArrayBuffer;
      const digest = await subtle.digest('SHA-256', buffer);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      return sha256FallbackHex(payload);
    }
  }
  return sha256FallbackHex(payload);
}

/**
 * Builds a chained ALCOA+ audit entry linked to the previous entry's SHA-256
 * hash (or 64 zeroes for genesis) over `${index}|${timestampIst}|${eventType}|${summary}|${prevHash}`.
 */
export async function buildSignedAuditEntry(
  chain: AuditHashEntry[],
  eventType: string,
  summary: string,
  timestampIst?: string,
): Promise<AuditHashEntry> {
  const lastEntry = chain.at(-1);
  const index = lastEntry ? lastEntry.index + 1 : 0;
  const prevHash = lastEntry ? lastEntry.sha256Hash : GENESIS_HASH;
  const resolvedTimestamp = timestampIst ?? formatIstTimestamp();
  const canonicalPayload = `${index}|${resolvedTimestamp}|${eventType}|${summary}|${prevHash}`;
  const sha256Hash = await computeSha256Hex(canonicalPayload);

  return {
    index,
    timestampIst: resolvedTimestamp,
    eventType,
    summary,
    prevHash,
    sha256Hash,
  };
}

/**
 * Verifies that every entry in the audit chain contains valid 64-char hex hashes
 * and each entry's `prevHash` matches the preceding entry's `sha256Hash`.
 */
export function verifyHashChainLinkage(chain: AuditHashEntry[]): boolean {
  if (chain.length === 0) {
    return false;
  }

  for (let i = 0; i < chain.length; i += 1) {
    const entry = chain[i];
    if (
      !HEX_64_PATTERN.test(entry.prevHash) ||
      !HEX_64_PATTERN.test(entry.sha256Hash)
    ) {
      return false;
    }
    if (i > 0 && entry.prevHash !== chain[i - 1].sha256Hash) {
      return false;
    }
  }

  return true;
}

/**
 * Converts a UTC ISO-8601 timestamp string into an Asia/Kolkata `HH:MM` label.
 */
export function utcIsoToIstHHMM(isoStr: string): string {
  const ms = Date.parse(isoStr);
  if (Number.isNaN(ms)) {
    return isoStr.slice(11, 16);
  }
  const ist = new Date(ms + 5.5 * 3600 * 1000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
