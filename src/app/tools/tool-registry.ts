import { Type } from '@angular/core';

/* ============================================================
   TOOL REGISTRY — single source of truth for the toolkit.
   Adding a tool = one entry here + one standalone component.
   Routes (tools.routes.ts) and the hub grid are generated from
   this array, so nothing else needs to change.
   ============================================================ */

export type ToolCategory = 'pdf' | 'image' | 'video' | 'dev';
export type ToolStatus = 'live' | 'planned';

export interface ToolDef {
  id: string;            // URL segment: /tools/<id>
  name: string;
  category: ToolCategory;
  description: string;
  libs: string[];        // what it runs on — shown on the card
  status: ToolStatus;
  load?: () => Promise<Type<unknown>>; // required when status === 'live'
}

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  pdf: 'PDF',
  image: 'Image',
  video: 'Video',
  dev: 'Developer',
};

export const TOOLS: ToolDef[] = [
  // ── PDF ───────────────────────────────────────────────
  {
    id: 'pdf-merge', name: 'Merge PDF', category: 'pdf', status: 'live',
    description: 'Combine several PDFs into one, in the order you choose.',
    libs: ['pdf-lib'],
    load: () => import('./tools/pdf-merge.component').then(m => m.PdfMergeComponent),
  },
  {
    id: 'pdf-split', name: 'Split PDF', category: 'pdf', status: 'live',
    description: 'Extract page ranges into separate PDFs.',
    libs: ['pdf-lib', 'jszip'],
    load: () => import('./tools/pdf-split.component').then(m => m.PdfSplitComponent),
  },
  {
    id: 'pdf-compress', name: 'Compress PDF', category: 'pdf', status: 'live',
    description: 'Shrink scanned and image-heavy PDFs by redrawing pages at a lower resolution.',
    libs: ['pdf.js', 'pdf-lib', 'Web Worker'],
    load: () => import('./tools/pdf-compress.component').then(m => m.PdfCompressComponent),
  },
  {
    id: 'images-to-pdf', name: 'Images to PDF', category: 'pdf', status: 'live',
    description: 'Turn JPG/PNG images into a single PDF.',
    libs: ['pdf-lib'],
    load: () => import('./tools/images-to-pdf.component').then(m => m.ImagesToPdfComponent),
  },

  // ── IMAGE ─────────────────────────────────────────────
  {
    id: 'image-compress', name: 'Compress, Resize & Convert Image', category: 'image', status: 'live',
    description: 'Reduce file size, cap dimensions and convert between JPEG, WebP and PNG.',
    libs: ['Canvas API'],
    load: () => import('./tools/image-compress.component').then(m => m.ImageCompressComponent),
  },
  {
    id: 'exif-remover', name: 'EXIF Remover', category: 'image', status: 'live',
    description: 'See and strip GPS, camera and date metadata from JPEG/PNG without re-compressing.',
    libs: ['DataView', 'lossless'],
    load: () => import('./tools/exif-remover.component').then(m => m.ExifRemoverComponent),
  },

  // ── VIDEO ─────────────────────────────────────────────
  {
    id: 'video-trim', name: 'Trim Video', category: 'video', status: 'live',
    description: 'Cut a clip by start and end time: instant stream copy, or frame-accurate re-encode.',
    libs: ['ffmpeg.wasm', 'WebAssembly'],
    load: () => import('./tools/video-trim.component').then(m => m.VideoTrimComponent),
  },
  {
    id: 'video-frames', name: 'Extract Frames', category: 'video', status: 'live',
    description: 'Export frames from a video as images at a chosen interval, as a .zip.',
    libs: ['ffmpeg.wasm', 'jszip'],
    load: () => import('./tools/video-frames.component').then(m => m.VideoFramesComponent),
  },

  // ── DEVELOPER ─────────────────────────────────────────
  {
    id: 'json-formatter', name: 'JSON Formatter', category: 'dev', status: 'live',
    description: 'Format, minify and validate JSON, with the exact error line and column.',
    libs: ['native JSON'],
    load: () => import('./tools/json-formatter.component').then(m => m.JsonFormatterComponent),
  },
  {
    id: 'base64', name: 'Base64 Encode / Decode', category: 'dev', status: 'live',
    description: 'UTF-8 safe Base64 and Base64URL for text and files.',
    libs: ['TextEncoder'],
    load: () => import('./tools/base64.component').then(m => m.Base64Component),
  },
  {
    id: 'jwt-decoder', name: 'JWT Decoder', category: 'dev', status: 'live',
    description: 'Read a token’s header and claims, with expiry shown as real dates.',
    libs: ['native'],
    load: () => import('./tools/jwt-decoder.component').then(m => m.JwtDecoderComponent),
  },
  {
    id: 'regex-tester', name: 'Regex Tester', category: 'dev', status: 'live',
    description: 'Live match highlighting, capture groups and replace, with a timeout guard.',
    libs: ['RegExp', 'Web Worker'],
    load: () => import('./tools/regex-tester.component').then(m => m.RegexTesterComponent),
  },
  {
    id: 'csv-json', name: 'CSV ⇄ JSON', category: 'dev', status: 'live',
    description: 'Convert between CSV and JSON, with delimiter detection.',
    libs: ['papaparse'],
    load: () => import('./tools/csv-json.component').then(m => m.CsvJsonComponent),
  },
  {
    id: 'password-generator', name: 'Password Generator', category: 'dev', status: 'live',
    description: 'Cryptographically random passwords with an entropy readout.',
    libs: ['Web Crypto'],
    load: () => import('./tools/password-generator.component').then(m => m.PasswordGeneratorComponent),
  },
  {
    id: 'qr-generator', name: 'QR Code Generator', category: 'dev', status: 'live',
    description: 'Make QR codes for text, URLs and Wi-Fi, exported as PNG or SVG.',
    libs: ['qrcode'],
    load: () => import('./tools/qr-generator.component').then(m => m.QrGeneratorComponent),
  },
];

export const findTool = (id: string) => TOOLS.find(t => t.id === id);
