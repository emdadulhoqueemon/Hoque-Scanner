import { describe, it, expect, beforeEach, vi } from 'vitest';
const fake = vi.hoisted(() => ({ store: new Map(), writes: [] }));
vi.mock('../src/firebase.js', () => ({
  db: {}, doc: (_db, ...path) => path.join('/'),
  setDoc: async (key, data) => { fake.store.set(key, data); fake.writes.push(key); },
  getDoc: async key => ({ exists: () => fake.store.has(key), data: () => fake.store.get(key) }),
}));
vi.mock('../src/lib/cloudImage.js', () => ({ compressPageImage: async (_input, opts) => {
  expect(opts.maxEdge).toBe(1600); expect(opts.mime).toBe('image/jpeg'); expect(opts.maxQuality).toBe(.82);
  return { dataUrl: 'data:image/jpeg;base64,YWJj', bytes: 3, width: 1200, height: 1600 };
} }));
import { uploadCloudFile, downloadCloudFile } from '../src/lib/cloudFiles.js';

describe('cloud file payloads', () => {
  beforeEach(() => { fake.store.clear(); fake.writes.length = 0; });
  it('uploads compressed pages and reconstructs locally usable scan assets', async () => {
    const meta = { id: 'scan1', kind: 'scan', filter: 'magic' };
    const assets = { pages: [{ id: 'p1', output: 'original pixels' }, { id: 'p2', output: 'more pixels' }] };
    const manifest = await uploadCloudFile('alice', meta, assets, 'v1');
    expect(fake.writes).toEqual(['users/alice/documents/scan1/pages/v1_0', 'users/alice/documents/scan1/pages/v1_1']);
    const result = await downloadCloudFile('alice', { ...meta, ...manifest });
    expect(result.pages.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(result.pages[0].output).toBe('data:image/jpeg;base64,YWJj');
    expect(result.pages[0].source).toBeNull();
  });
  it('round-trips front and back ID sides', async () => {
    const meta = { id: 'card', kind: 'id', idLayout: 'side-by-side' };
    const manifest = await uploadCloudFile('alice', meta, { front: { id: 'f', output: 'x' }, back: { id: 'b', output: 'y' } }, 'v2');
    const result = await downloadCloudFile('alice', { ...meta, ...manifest });
    expect(result.front.id).toBe('f'); expect(result.back.id).toBe('b'); expect(result.layout).toBe('side-by-side');
  });
  it('chunks PDFs and verifies the reconstructed bytes', async () => {
    const bytes = Uint8Array.from({ length: 900001 }, (_, i) => i % 251);
    const meta = { id: 'pdf', kind: 'pdf' };
    const manifest = await uploadCloudFile('alice', meta, { blob: new Blob([bytes], { type: 'application/pdf' }) }, 'v3');
    expect(manifest.fileParts).toBe(3);
    const result = await downloadCloudFile('alice', { ...meta, ...manifest });
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(bytes);
    fake.store.delete('users/alice/documents/pdf/pages/v3_1');
    await expect(downloadCloudFile('alice', { ...meta, ...manifest })).rejects.toThrow('incomplete');
  });
});
