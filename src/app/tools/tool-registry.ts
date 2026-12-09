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
    id: 'pdf-split', name: 'Split PDF', category: 'pdf', status: 'planned',
    description: 'Extract page ranges into separate PDFs.',
    libs: ['pdf-lib'],
  },
  {
    id: 'pdf-compress', name: 'Compress PDF', category: 'pdf', status: 'planned',
    description: 'Shrink scanned PDFs by re-rendering pages at a lower resolution.',
    libs: ['pdfjs-dist', 'pdf-lib'],
  },
  {
    id: 'images-to-pdf', name: 'Images to PDF', category: 'pdf', status: 'planned',
    description: 'Turn JPG/PNG images into a single PDF.',
    libs: ['pdf-lib'],
  },

  // ── IMAGE ─────────────────────────────────────────────
  {
    id: 'image-compress', name: 'Compress, Resize & Convert Image', category: 'image', status: 'live',
    description: 'Reduce file size, cap dimensions and convert between JPEG, WebP and PNG.',
    libs: ['Canvas API'],
    load: () => import('./tools/image-compress.component').then(m => m.ImageCompressComponent),
  },
  {
    id: 'exif-remover', name: 'EXIF Remover', category: 'image', status: 'planned',
    description: 'Show and strip GPS, camera and other metadata from photos.',
    libs: ['Canvas API', 'DataView'],
  },

  // ── VIDEO ─────────────────────────────────────────────
  {
    id: 'video-trim', name: 'Trim Video', category: 'video', status: 'planned',
    description: 'Cut a clip by start and end time without re-encoding.',
    libs: ['ffmpeg.wasm'],
  },
  {
    id: 'video-frames', name: 'Extract Frames', category: 'video', status: 'planned',
    description: 'Export frames from a video as images at a chosen interval.',
    libs: ['ffmpeg.wasm'],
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
    id: 'regex-tester', name: 'Regex Tester', category: 'dev', status: 'planned',
    description: 'Live match highlighting with capture groups and flags.',
    libs: ['native RegExp'],
  },
  {
    id: 'csv-json', name: 'CSV ⇄ JSON', category: 'dev', status: 'planned',
    description: 'Convert between CSV and JSON, with delimiter detection.',
    libs: ['papaparse'],
  },
  {
    id: 'password-generator', name: 'Password Generator', category: 'dev', status: 'planned',
    description: 'Cryptographically random passwords with an entropy readout.',
    libs: ['Web Crypto'],
  },
  {
    id: 'qr-generator', name: 'QR Code Generator', category: 'dev', status: 'planned',
    description: 'Make QR codes for text, URLs and Wi-Fi, exported as PNG or SVG.',
    libs: ['qrcode'],
  },
];

export const findTool = (id: string) => TOOLS.find(t => t.id === id);
