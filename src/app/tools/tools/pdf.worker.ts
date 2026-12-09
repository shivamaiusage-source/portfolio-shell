/// <reference lib="webworker" />
// pdf.js parses PDFs in a worker. Importing its worker build here lets the
// Angular CLI bundle it as its own chunk (no CDN, no extra asset config).
import 'pdfjs-dist/build/pdf.worker.min.mjs';
