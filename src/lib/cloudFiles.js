// Versioned Firestore payloads: write immutable parts first, then publish the
// manifest in the document metadata. No full-resolution originals are changed.
import { db, doc, setDoc, getDoc } from '../firebase.js';
import { compressPageImage } from './cloudImage.js';
import { bytesToBase64, base64ToBytes, cloudPageToAsset } from './cloudCodec.js';

const CHUNK_BYTES = 450_000;
const MAX_IMAGE_BYTES = 680 * 1024;
const partRef = (uid, id, rev, index) => doc(db, 'users', uid, 'documents', id, 'pages', `${rev}_${index}`);

export async function uploadCloudFile(uid, meta, assets, revision) {
  if (!revision || !/^[a-zA-Z0-9_-]+$/.test(revision)) throw new Error('Invalid file revision.');
  if (meta.kind === 'pdf') {
    if (!assets?.blob) throw new Error('The PDF is not available on this device.');
    const bytes = new Uint8Array(await assets.blob.arrayBuffer());
    const count = Math.ceil(bytes.length / CHUNK_BYTES);
    if (!count) throw new Error('The PDF is empty.');
    for (let i = 0; i < count; i++) {
      await setDoc(partRef(uid, meta.id, revision, i), { index: i, revision, type: 'chunk', data: bytesToBase64(bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES)) });
    }
    return { fileRevision: revision, fileParts: count, fileType: 'pdf', fileBytes: bytes.length };
  }
  const pages = meta.kind === 'id' ? [assets?.front, assets?.back] : assets?.pages;
  if (!pages?.length || pages.some(p => !p?.output)) throw new Error('Some processed pages are not available on this device.');
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const image = await compressPageImage(page.output, { mime: 'image/jpeg', maxEdge: 1600, maxQuality: .82, minQuality: .4, targetBytes: 640 * 1024, maxBytes: MAX_IMAGE_BYTES });
    if (image.bytes > MAX_IMAGE_BYTES || image.dataUrl.length > 930_000) throw new Error('A page is too large to sync safely.');
    await setDoc(partRef(uid, meta.id, revision, i), {
      index: i, revision, type: 'page', data: image.dataUrl,
      id: page.id || `page-${i}`, name: page.name || '', w: image.width, h: image.height,
      filter: page.filter || meta.filter || 'magic', adjust: page.adjust || null,
    });
  }
  return { fileRevision: revision, fileParts: pages.length, fileType: meta.kind === 'id' ? 'id' : 'scan', fileBytes: 0 };
}

export async function downloadCloudFile(uid, meta) {
  const { fileRevision: rev, fileParts: count, fileType } = meta;
  if (!rev || !Number.isSafeInteger(count) || count < 1 || count > 10000) throw new Error('The cloud file is not ready yet. Try again after sync completes.');
  const parts = [];
  // Limit memory and concurrent Firestore requests on mobile devices.
  for (let i = 0; i < count; i++) {
    const snap = await getDoc(partRef(uid, meta.id, rev, i));
    const part = snap.exists() ? snap.data() : null;
    if (!part || part.revision !== rev || part.index !== i || typeof part.data !== 'string') throw new Error('The cloud file is incomplete. Please try again.');
    parts.push(part);
  }
  if (fileType === 'pdf') {
    if (parts.some(p => p.type !== 'chunk')) throw new Error('Invalid PDF data in cloud.');
    const blob = new Blob(parts.map(p => base64ToBytes(p.data)), { type: 'application/pdf' });
    if (meta.fileBytes && blob.size !== meta.fileBytes) throw new Error('The cloud PDF is incomplete.');
    return { blob };
  }
  if (parts.some(p => p.type !== 'page' || !p.data.startsWith('data:image/jpeg;base64,'))) throw new Error('Invalid page data in cloud.');
  const pages = parts.map(p => cloudPageToAsset({ ...p, rev }));
  return fileType === 'id' ? { front: pages[0], back: pages[1], layout: meta.idLayout || 'stacked', filter: meta.filter || 'magic' } : { pages };
}
