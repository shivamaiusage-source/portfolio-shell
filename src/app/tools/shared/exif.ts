/* ============================================================
   Lossless metadata reading and stripping for JPEG and PNG.
   Works on the raw bytes, so image data is copied untouched:
   no re-encoding and no quality loss.
   ============================================================ */

export interface MetaField { label: string; value: string; sensitive?: boolean; }
export interface MetaReport { format: 'jpeg' | 'png'; fields: MetaField[]; blocks: string[]; orientation: number; }
export interface StripResult { bytes: Uint8Array; removed: string[]; }

const JPEG_SOI = 0xffd8;
const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

export function detectFormat(b: Uint8Array): 'jpeg' | 'png' | null {
  if (b.length > 3 && ((b[0] << 8) | b[1]) === JPEG_SOI) return 'jpeg';
  if (b.length > 8 && PNG_SIG.every((v, i) => b[i] === v)) return 'png';
  return null;
}

// ── JPEG segment walker ────────────────────────────────────
interface Segment { marker: number; start: number; end: number; data: Uint8Array; }

function jpegSegments(b: Uint8Array): { segs: Segment[]; scanStart: number } {
  const segs: Segment[] = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw new Error('Corrupt JPEG: expected a marker.');
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; } // fill byte
    if (marker === 0xda) return { segs, scanStart: i }; // SOS: compressed data follows
    const len = (b[i + 2] << 8) | b[i + 3];
    const end = i + 2 + len;
    if (end > b.length) throw new Error('Corrupt JPEG: segment runs past the end.');
    segs.push({ marker, start: i, end, data: b.subarray(i + 4, end) });
    i = end;
  }
  throw new Error('Corrupt JPEG: no image data found.');
}

const ascii = (d: Uint8Array, n: number) => String.fromCharCode(...d.subarray(0, n));
const isExif = (s: Segment) => s.marker === 0xe1 && ascii(s.data, 6) === 'Exif\0\0';
const isXmp = (s: Segment) => s.marker === 0xe1 && ascii(s.data, 28).startsWith('http://ns.adobe.com/xap/');

// ── TIFF/EXIF IFD reader ───────────────────────────────────
const TAGS: Record<number, [string, boolean?]> = {
  0x010f: ['Camera make'], 0x0110: ['Camera model'], 0x0131: ['Software'],
  0x0132: ['Modified'], 0x013b: ['Artist', true], 0x8298: ['Copyright'],
  0x9003: ['Taken', true], 0xa434: ['Lens'], 0xa431: ['Camera serial no.', true],
  0xa430: ['Owner name', true], 0x9286: ['User comment', true],
};

function readTiff(t: Uint8Array) {
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const le = t[0] === 0x49; // "II" little-endian, "MM" big-endian
  const u16 = (o: number) => v.getUint16(o, le);
  const u32 = (o: number) => v.getUint32(o, le);
  const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  const readIfd = (off: number) => {
    const out = new Map<number, unknown>();
    if (off + 2 > t.length) return out;
    const n = u16(off);
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12;
      if (e + 12 > t.length) break;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const bytes = (SIZE[type] ?? 1) * count;
      const p = bytes <= 4 ? e + 8 : u32(e + 8);
      if (p + bytes > t.length) continue;
      if (type === 2 || type === 7) out.set(tag, ascii(t.subarray(p), count).replace(/\0+$/, '').trim());
      else if (type === 3) out.set(tag, u16(p));
      else if (type === 4) out.set(tag, u32(p));
      else if (type === 5) out.set(tag, Array.from({ length: count }, (_, j) => u32(p + j * 8) / (u32(p + j * 8 + 4) || 1)));
    }
    return out;
  };

  const ifd0 = readIfd(u32(4));
  const exif = typeof ifd0.get(0x8769) === 'number' ? readIfd(ifd0.get(0x8769) as number) : new Map();
  const gps = typeof ifd0.get(0x8825) === 'number' ? readIfd(ifd0.get(0x8825) as number) : new Map();
  return { ifd0, exif, gps };
}

function exifFields(tiff: Uint8Array): { fields: MetaField[]; orientation: number } {
  const { ifd0, exif, gps } = readTiff(tiff);
  const fields: MetaField[] = [];
  for (const map of [ifd0, exif]) {
    for (const [tag, val] of map) {
      const def = TAGS[tag];
      if (def && val !== '' && val !== undefined) fields.push({ label: def[0], value: String(val), sensitive: def[1] });
    }
  }
  const lat = gps.get(2) as number[] | undefined, lon = gps.get(4) as number[] | undefined;
  if (lat && lon) {
    const dec = (d: number[], ref: unknown, neg: string) => (d[0] + d[1] / 60 + d[2] / 3600) * (ref === neg ? -1 : 1);
    const la = dec(lat, gps.get(1), 'S'), lo = dec(lon, gps.get(3), 'W');
    fields.unshift({ label: 'GPS location', value: `${la.toFixed(6)}, ${lo.toFixed(6)}`, sensitive: true });
  }
  const orientation = typeof ifd0.get(0x0112) === 'number' ? (ifd0.get(0x0112) as number) : 1;
  return { fields, orientation };
}

// ── PNG chunk walker ───────────────────────────────────────
interface Chunk { type: string; start: number; end: number; data: Uint8Array; }
const META_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

function pngChunks(b: Uint8Array): Chunk[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Chunk[] = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = v.getUint32(i);
    const type = ascii(b.subarray(i + 4), 4);
    const end = i + 12 + len;
    if (end > b.length) throw new Error('Corrupt PNG: chunk runs past the end.');
    out.push({ type, start: i, end, data: b.subarray(i + 8, i + 8 + len) });
    i = end;
    if (type === 'IEND') break;
  }
  return out;
}

// ── Public API ─────────────────────────────────────────────
export function readMetadata(b: Uint8Array): MetaReport {
  const format = detectFormat(b);
  if (format === 'jpeg') {
    const { segs } = jpegSegments(b);
    const blocks: string[] = [];
    let fields: MetaField[] = [], orientation = 1;
    for (const s of segs) {
      if (isExif(s)) { blocks.push('EXIF'); ({ fields, orientation } = exifFields(s.data.subarray(6))); }
      else if (isXmp(s)) blocks.push('XMP');
      else if (s.marker === 0xed) blocks.push('IPTC / Photoshop');
      else if (s.marker === 0xfe) blocks.push('Comment');
    }
    return { format, fields, blocks, orientation };
  }
  if (format === 'png') {
    const blocks: string[] = [];
    let fields: MetaField[] = [];
    for (const c of pngChunks(b)) {
      if (!META_CHUNKS.has(c.type)) continue;
      blocks.push(c.type);
      if (c.type === 'eXIf') fields = exifFields(c.data).fields;
      if (c.type === 'tEXt') {
        const z = c.data.indexOf(0);
        fields.push({ label: ascii(c.data, z), value: ascii(c.data.subarray(z + 1), Math.min(120, c.data.length - z - 1)) });
      }
    }
    return { format, fields, blocks, orientation: 1 };
  }
  throw new Error('Only JPEG and PNG are supported. Use the Compress tool for other formats: re-encoding also removes metadata.');
}

/** Minimal EXIF block holding only the Orientation tag, so stripped photos still display upright. */
export function orientationOnlyExif(orientation: number): Uint8Array {
  const body = [
    ...'Exif\0\0'.split('').map(c => c.charCodeAt(0)),
    0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8,           // "MM", 42, IFD0 at offset 8
    0, 1,                                         // 1 entry
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, // Orientation, SHORT, count 1
    0, 0, 0, 0,                                   // no next IFD
  ];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

export function stripMetadata(b: Uint8Array, keepOrientation = true): StripResult {
  const format = detectFormat(b);
  const removed: string[] = [];
  const parts: Uint8Array[] = [];

  if (format === 'jpeg') {
    const { segs, scanStart } = jpegSegments(b);
    let orientation = 1;
    parts.push(b.subarray(0, 2)); // SOI
    for (const s of segs) {
      const drop = s.marker === 0xe1 || s.marker === 0xed || s.marker === 0xfe; // EXIF/XMP, IPTC, comment
      if (!drop) { parts.push(b.subarray(s.start, s.end)); continue; }
      if (isExif(s)) orientation = exifFields(s.data.subarray(6)).orientation;
      removed.push(isExif(s) ? 'EXIF' : isXmp(s) ? 'XMP' : s.marker === 0xed ? 'IPTC' : s.marker === 0xfe ? 'Comment' : 'APP1');
    }
    // JFIF expects its APP0 segment first, so the stub EXIF goes right after it.
    if (keepOrientation && orientation !== 1) parts.splice(segs[0]?.marker === 0xe0 ? 2 : 1, 0, orientationOnlyExif(orientation));
    parts.push(b.subarray(scanStart));
  } else if (format === 'png') {
    parts.push(b.subarray(0, 8));
    for (const c of pngChunks(b)) {
      if (META_CHUNKS.has(c.type)) removed.push(c.type);
      else parts.push(b.subarray(c.start, c.end));
    }
  } else {
    throw new Error('Only JPEG and PNG are supported.');
  }

  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return { bytes: out, removed };
}
