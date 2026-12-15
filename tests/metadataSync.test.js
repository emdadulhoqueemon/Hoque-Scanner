import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const fake = vi.hoisted(() => ({ writes: [], listener: null }));
vi.mock('../src/firebase.js', () => ({
  db: {}, collection: (...p) => p.slice(1).join('/'), doc: (...p) => p.slice(1).join('/'),
  setDoc: async (ref, value) => { fake.writes.push({ ref, value }); },
  onSnapshot: (_ref, _options, next) => { fake.listener = next; return () => {}; },
}));
vi.mock('../src/lib/db.js', () => ({ getMeta: async () => ({}), setMeta: async () => {} }));
import { metadataPayload, startMetadataSync } from '../src/lib/metadataSync.js';
const flush = async () => { await vi.advanceTimersByTimeAsync(300); };

describe('metadata-only sync', () => {
  beforeEach(() => { vi.useFakeTimers(); fake.writes = []; fake.listener = null; });
  afterEach(() => vi.useRealTimers());
  it('never includes raw assets in outgoing metadata', () => {
    const data = metadataPayload({ id: 'a', title: 'Scan', thumb: 'x'.repeat(100001), source: 'private pixels', blob: 'private pdf', starred: true, tags: ['school'], folder: 'work' });
    expect(data.thumb).toBeNull(); expect(data.starred).toBe(true); expect(data.tags).toEqual(['school']);
    expect(data).not.toHaveProperty('source'); expect(data).not.toHaveProperty('blob');
  });
  it('waits for an authoritative snapshot and uploads metadata only', async () => {
    const local = { id: 'a', kind: 'scan', title: 'Local', updatedAt: 10, source: 'secret' };
    let change;
    const h = { getLocalDocs: () => [local], applyPull: vi.fn(), hasLocalAssets: async () => true, applyRemoteDelete: vi.fn(), markCloudSynced: vi.fn(), onStatus: vi.fn(), onLocalChange: fn => { change = fn; return () => {}; } };
    const sync = startMetadataSync('alice', h);
    fake.listener({ metadata: { fromCache: true }, forEach() {} }); change({ type: 'save' }); await flush();
    expect(fake.writes).toHaveLength(0); expect(h.onStatus).toHaveBeenCalledWith({ state: 'offline' });
    fake.listener({ metadata: { fromCache: false }, forEach() {} }); await flush();
    expect(fake.writes).toHaveLength(1); expect(fake.writes[0].ref).toBe('users/alice/documents/a');
    expect(fake.writes[0].value).not.toHaveProperty('source'); sync.stop();
  });
  it('does not delete local originals when remote metadata is deleted', async () => {
    const h = { getLocalDocs: () => [{ id: 'a', cloudUid: 'alice', updatedAt: 1 }], applyPull: vi.fn(), hasLocalAssets: async () => true, applyRemoteDelete: vi.fn(), markCloudSynced: vi.fn(), onStatus: vi.fn(), onLocalChange: () => () => {} };
    const sync = startMetadataSync('alice', h);
    fake.listener({ metadata: { fromCache: false }, forEach(fn) { fn({ id: 'a', data: () => ({ deleted: true, updatedAt: 20 }) }); } });
    await flush(); expect(h.applyRemoteDelete).not.toHaveBeenCalled(); sync.stop();
  });
  it('does not upload a different account’s documents', async () => {
    const h = { getLocalDocs: () => [{ id: 'a', cloudUid: 'bob', updatedAt: 1 }], applyPull: vi.fn(), hasLocalAssets: async () => true, applyRemoteDelete: vi.fn(), markCloudSynced: vi.fn(), onStatus: vi.fn(), onLocalChange: () => () => {} };
    const sync = startMetadataSync('alice', h); fake.listener({ metadata: { fromCache: false }, forEach() {} }); await flush();
    expect(fake.writes).toHaveLength(0); sync.stop();
  });
});
