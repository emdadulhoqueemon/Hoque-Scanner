// Shared constants and document presets for Hoque Scanner.

export const APP_NAME = 'Hoque Scanner';
export const APP_TAGLINE = 'Clean scans. Zero watermarks.';

/** Visual theme tokens mirrored in tailwind.config.js */
export const PRIMARY = '#19B596';

/** Floor for the long edge of processed scan outputs (pixels). */
export const SCAN_LONG_EDGE = 2339; // ~200 DPI for an A4 page
export const SCAN_SHORT_EDGE = 1654;
export const SCAN_MIN_LONG_EDGE = 2200;
export const SCAN_MAX_LONG_EDGE = 4000;

/** Upload limits */
export const MAX_INPUT_EDGE = 3200; // downscale huge phone photos before storing
export const MAX_BATCH_FILES = 40;

export const JPEG_QUALITY = 0.9;

/** PDF page presets (portrait dimensions in points) */
export const PAGE_PRESETS = {
  a4: { id: 'a4', label: 'A4', hint: '210 × 297 mm', width: 595.28, height: 841.89 },
  letter: { id: 'letter', label: 'Letter', hint: '8.5 × 11 in', width: 612, height: 792 },
  legal: { id: 'legal', label: 'Legal', hint: '8.5 × 14 in', width: 612, height: 1008 },
  auto: { id: 'auto', label: 'Auto-Fit to Image', hint: 'Page matches each image', width: null, height: null },
};

export const PAGE_SIZES = Object.values(PAGE_PRESETS);

export const DEFAULT_PDF_OPTIONS = {
  pageSize: 'a4',
  orientation: 'auto', // 'auto' | 'portrait' | 'landscape'
  margin: 'small', // 'none' | 'small' | 'medium'
  quality: 'high', // 'standard' | 'high' | 'max'
};

export const MARGIN_OPTIONS = [
  { id: 'none', label: 'None', pt: 0 },
  { id: 'small', label: 'Small', pt: 18 },
  { id: 'medium', label: 'Medium', pt: 36 },
];

export const QUALITY_OPTIONS = [
  { id: 'standard', label: 'Small file', hint: '150 DPI · smaller PDF', longEdge: 1654, jpeg: 0.82 },
  { id: 'high', label: 'Recommended', hint: '200 DPI · crisp text', longEdge: 2339, jpeg: 0.9 },
  { id: 'max', label: 'Best quality', hint: '300 DPI · largest file', longEdge: 3508, jpeg: 0.95 },
];

/** Scanner filter identifiers */
export const FILTERS = [
  { id: 'original', label: 'Original', hint: 'Unprocessed crop' },
  { id: 'lighten', label: 'Lighten', hint: 'Lift dark areas gently' },
  { id: 'enhance', label: 'Enhance', hint: 'Balance colour and sharpen text' },
  { id: 'magic', label: 'Magic Pro', hint: 'Clean paper and preserve colour' },
  { id: 'clean-white', label: 'Clean White', hint: 'Brighten paper while retaining dark ink' },
  { id: 'no-shadow', label: 'No Shadow', hint: 'Correct uneven illumination' },
  { id: 'no-handwritten', label: 'No Handwritten', hint: 'Fade coloured and light marks; may remove coloured print too' },
  { id: 'bw', label: 'B&W', hint: 'Adaptive black and white' },
  { id: 'eco', label: 'Eco', hint: 'Lightweight ink-saving grayscale' },
  { id: 'gray', label: 'Grayscale', hint: 'Balanced neutral gray' },
  { id: 'invert', label: 'Invert', hint: 'Invert colours for a dark background' },
];

export const FILTER_LABELS = Object.fromEntries(FILTERS.map((f) => [f.id, f.label]));

export const DEFAULT_ADJUST = { brightness: 0, contrast: 0, sharpness: 0 };

/** ID card physical size in mm (ISO/IEC 7810 ID-1: 85.60 × 53.98 mm) */
export const ID_CARD = { widthMm: 85.6, heightMm: 53.98, aspect: 85.6 / 53.98 };

export const ID_LAYOUTS = [
  { id: 'stacked', label: 'Stacked', hint: 'Front above back' },
  { id: 'side', label: 'Side by side', hint: 'Front and back in a row' },
];

export const DOC_KINDS = {
  scan: 'Document',
  id: 'ID Card',
  pdf: 'PDF',
};

/** Default document title generator */
export function defaultDocTitle(kind = 'scan') {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
  return kind === 'id' ? `ID Card ${stamp}` : `Scan ${stamp}`;
}
