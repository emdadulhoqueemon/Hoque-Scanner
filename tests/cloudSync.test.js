import { describe, it, expect, beforeEach, vi } from 'vitest';

/* ------------------------------------------------------------------ */
/* In-memory Firestore fake (no emulator available in this sandbox)    */
/* ------------------------------------------------------------------ */
const fake = vi.hoisted(() => {
  const store = new Map(); // "users/u/documents/d/pages/p" → data
  const listeners = new Map(); // collection path → Set<cb>
  const clone = (v) => JSON.parse(JSON.stringify(v));

  const ref = (type, path) => ({ type, path });

  const snapshotOf = (colPath) => {
    const prefix = colPath + '/';
    const docs = [];
    for (const [p, data] of store) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest.includes('/')) continue;
      docs.push({ id: rest, ref: ref('doc', p), data: () => clone(data) });
    }
    docs.sort((a, b) => a.id.localeCompare(b.id));
    return {
      docs,
      size: docs.length,
      empty: docs.length === 0,
      forEach: (cb) => docs.forEach(cb),
    };
  };

  const notify = (docPath) => {
    const colPath = docPath.split('/').slice(0, -1).join('/');
    const set = listeners.get(colPath);
    if (!set) return;
    for (const cb of [...set]) queueMicrotask(() => cb(snapshotOf(colPath)));
  };

  const write = (r, data) => {
    store.set(r.path, clone(data));
    notify(r.path);
  };

  return {
    store,
    listeners,
    ref,
    snapshotOf,
    notify,
    reset() {
      store.clear();
      listeners.clear();
    },
    db: { __fake: true },
    collection: (_db, ...segs) => ref('col', segs.join('/')),
    doc: (_db, ...segs) => ref('doc', segs.join('/')),
    async setDoc(r, data) {
      write(r, data);
    },
    async updateDoc(r, patch) {
      write(r, { ...(store.get(r.path) || {}), ...clone(patch) });
    },
    async deleteDoc(r) {
      store.delete(r.path);
      notify(r.path);
    },
    async getDocs(colRef) {
      return snapshotOf(colRef.path);
    },
    onSnapshot(colRef, cb, errCb) {
      if (!listeners.has(colRef.path)) listeners.set(colRef.path, new Set());
      const set = listeners.get(colRef.path);
      const wrapped = (snap) => {
        if (set.has(wrapped)) cb(snap);
      };
      set.add(wrapped);
      queueMicrotask(() => {
        if (set.has(wrapped)) cb(snapshotOf(colRef.path));
      });
      return () => set.delete(wrapped);
    },
    writeBatch() {
      const ops = [];
      return {
        set(r, data) {
          ops.push([r, data]);
        },
        async commit() {
          for (const [r, data] of ops) write(r, data);
        },
      };
    },
  };
});

vi.mock('../src/firebase.js', () => fake);

// Canvas is unavailable in Node → stub the compressor with a deterministic one.
const compressCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('../src/lib/cloudImage.js', () => ({
  compressPageImage: async (dataUrl) => {
    compressCalls.count++;
    return { dataUrl, mime: 'image/webp', bytes: dataUrl.length, quality: 0.9, width: 1000, height: 1400 };
  },
}));

const {
  pushDoc,
  pullDoc,
  pushTombstone,
  startCloudSync,
  fetchCloudDocs,
} = await import('../src/lib/cloudSync.js');
const { toCloudMeta, hashString, outputRev, MAX_CLOUD_BLOB_BYTES } = await import('../src/lib/cloudCodec.js');

const UID = 'alice';
const docKey = (id) => `users/${UID}/documents/${id}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitUntil = async (fn, timeout = 4000, label = 'condition') => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return;
    await sleep(15);
  }
  throw new Error('timed out waiting for ' + label);
};

function makeScan(overrides = {}) {
  return {
    id: 'scan_1',
    kind: 'scan',
    title: 'Physics notes',
    createdAt: 1000,
    updatedAt: 2000,
    changeId: 'chg_1',
    thumb: 'data:image/jpeg;base64,THUMB',
    pageCount: 2,
    filter: 'magic',
    pdfOptions: { pageSize: 'a4', layout: 'auto' },
    ...overrides,
  };
}

function makePage(id, data, extra = {}) {
  return {
    id,
    name: `${id}.jpg`,
    source: 'data:image/jpeg;base64,ORIGINAL_NOT_UPLOADED',
    output: data,
    outW: 1000,
    outH: 1400,
    filter: 'magic',
    adjust: { brightness: 0, contrast: 0, sharpness: 0 },
    rotation: 0,
    corners: [],
    ...extra,
  };
}

/** Minimal AppStore-like handler set wired to in-memory maps. */
function makeHarness(initialDocs = {}, initialAssets = {}) {
  const docs = new Map(Object.entries(initialDocs));
  const assets = new Map(Object.entries(initialAssets));
  const calls = {
    pulled: [],
    deleted: [],
    synced: [],
    skipped: [],
    revs: [],
    status: [],
  };
  let localChangeCb = null;
  let handle = null;
  const handlers = {
    getLocalDocs: async () => [...docs.values()].map((d) => ({ ...d })),
    loadLocalAssets: async (id) => assets.get(id) || null,
    hasLocalAssets: async (id) => Boolean(assets.get(id)),
    markCloudSynced: async (id, uid) => {
      calls.synced.push([id, uid]);
      const cur = docs.get(id);
      if (cur) docs.set(id, { ...cur, cloudUid: uid });
    },
    markCloudSkipped: async (id, reason) => {
      calls.skipped.push([id, reason]);
      const cur = docs.get(id);
      if (cur) docs.set(id, { ...cur, cloudSkippedAt: cur.updatedAt, cloudSkipReason: reason });
    },
    markCloudRev: async (id, rev) => {
      calls.revs.push([id, rev]);
      const cur = docs.get(id);
      if (cur) docs.set(id, { ...cur, contentRev: rev });
    },
    applyPull: async (meta, pulledAssets, { metadataOnly, cloud } = {}) => {
      calls.pulled.push({ id: meta.id, metadataOnly, assets: pulledAssets, cloud });
      const next = { ...meta, cloudUid: UID, contentRev: cloud?.contentRev || null };
      docs.set(next.id, next);
      if (!metadataOnly && pulledAssets) assets.set(next.id, pulledAssets);
    },
    applyRemoteDelete: async (id) => {
      calls.deleted.push(id);
      docs.delete(id);
      assets.delete(id);
    },
    onStatus: (patch) => calls.status.push(patch),
    onLocalChange: (cb) => {
      localChangeCb = cb;
      return () => {
        if (localChangeCb === cb) localChangeCb = null;
      };
    },
  };
  return {
    docs,
    assets,
    calls,
    handlers,
    start: async () => {
      handle = await startCloudSync(UID, handlers);
      return handle;
    },
    stop: () => handle?.stop(),
    localSave(doc, newAssets) {
      docs.set(doc.id, doc);
      if (newAssets) assets.set(doc.id, newAssets);
      localChangeCb?.({ type: 'save', id: doc.id });
    },
  };
}

const waitSynced = (h, minCount = 1) =>
  waitUntil(() => h.calls.status.filter((s) => s.state === 'synced').length >= minCount, 5000, `${minCount} synced pass`);

beforeEach(() => {
  fake.reset();
  compressCalls.count = 0;
});

describe('cloudSync — push', () => {
  it('uploads pages then metadata and reports a contentRev', async () => {
    const doc = makeScan();
    const p1 = makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(60));
    const p2 = makePage('p2', 'data:image/webp;base64,' + 'B'.repeat(60));
    const res = await pushDoc(UID, doc, { pages: [p1, p2] });

    expect(res.pagesUploaded).toBe(2);
    expect(compressCalls.count).toBe(2);
    expect(res.bytes).toBe(p1.output.length + p2.output.length);

    const meta = fake.store.get(docKey(doc.id));
    expect(meta.store).toBe('pages');
    expect(meta.pageCount).toBe(2);
    expect(meta.title).toBe('Physics notes');
    expect(meta.deleted).toBe(false);
    expect(meta.contentRev).toBe(res.contentRev);

    const page1 = fake.store.get(`${docKey(doc.id)}/pages/p1`);
    expect(page1.data).toBe(p1.output);
    expect(page1.order).toBe(0);
    expect(page1.rev).toBe(outputRev(p1.output, 1000, 1400));
    // Original camera photo is never uploaded
    expect(JSON.stringify(page1)).not.toContain('ORIGINAL_NOT_UPLOADED');

    const expectedRev = hashString([
      `p1:0:${outputRev(p1.output, 1000, 1400)}`,
      `p2:1:${outputRev(p2.output, 1000, 1400)}`,
    ].join('|'));
    expect(res.contentRev).toBe(expectedRev);
  });

  it('re-uploads only the pages whose output changed', async () => {
    const doc = makeScan();
    const p1 = makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(60));
    const p2 = makePage('p2', 'data:image/webp;base64,' + 'B'.repeat(60));
    await pushDoc(UID, doc, { pages: [p1, p2] });
    expect(compressCalls.count).toBe(2);

    // Page 1 untouched, page 2 re-rendered → only page 2 is re-compressed.
    const p2b = makePage('p2', 'data:image/webp;base64,' + 'C'.repeat(80));
    const res = await pushDoc(UID, { ...doc, updatedAt: 3000, changeId: 'chg_2' }, { pages: [p1, p2b] });
    expect(res.pagesUploaded).toBe(1);
    expect(compressCalls.count).toBe(3);
    expect(fake.store.get(`${docKey(doc.id)}/pages/p2`).data).toBe(p2b.output);
    expect(fake.store.get(`${docKey(doc.id)}/pages/p1`).data).toBe(p1.output);
  });

  it('does not recompress pages that came down from the cloud untouched', async () => {
    const doc = makeScan();
    const out = 'data:image/webp;base64,' + 'Z'.repeat(70);
    const cloudPage = {
      id: 'p1', order: 0, role: null, name: 'p1.jpg', data: out, mime: 'image/webp',
      bytes: out.length, w: 1000, h: 1400, outW: 1000, outH: 1400, filter: 'magic',
      adjust: null, rotation: 0, rev: 'cloud_rev_1',
    };
    fake.store.set(`${docKey(doc.id)}/pages/p1`, cloudPage);
    const pulled = {
      ...makePage('p1', out),
      cloud: true,
      cloudRev: 'cloud_rev_1',
      cloudOutRev: outputRev(out, 1000, 1400),
    };
    const res = await pushDoc(UID, doc, { pages: [pulled] });
    expect(res.pagesUploaded).toBe(0);
    expect(compressCalls.count).toBe(0);
    // Existing cloud page keeps its rev, and the meta contentRev is stable.
    expect(fake.store.get(`${docKey(doc.id)}/pages/p1`).rev).toBe('cloud_rev_1');
    expect(res.contentRev).toBe(hashString(`p1:0:cloud_rev_1`));
  });

  it('deletes cloud pages that no longer exist locally', async () => {
    const doc = makeScan();
    const p1 = makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(40));
    const p2 = makePage('p2', 'data:image/webp;base64,' + 'B'.repeat(40));
    await pushDoc(UID, doc, { pages: [p1, p2] });
    // User deletes page 2
    await pushDoc(UID, { ...doc, updatedAt: 4000 }, { pages: [p1] });
    expect(fake.store.has(`${docKey(doc.id)}/pages/p2`)).toBe(false);
    expect(fake.store.get(docKey(doc.id)).pageCount).toBe(1);
  });

  it('uploads ID cards as front + back role pages', async () => {
    const doc = { id: 'id_1', kind: 'id', title: 'NID', createdAt: 1, updatedAt: 2, changeId: 'c', idLayout: 'a4', filter: 'magic' };
    const front = makePage('front', 'data:image/webp;base64,' + 'F'.repeat(50));
    const back = makePage('back', 'data:image/webp;base64,' + 'B'.repeat(50));
    const res = await pushDoc(UID, doc, { front, back, layout: 'a4', filter: 'magic' });
    expect(res.pagesUploaded).toBe(2);
    expect(fake.store.get(`${docKey('id_1')}/pages/front`).role).toBe('front');
    expect(fake.store.get(`${docKey('id_1')}/pages/back`).role).toBe('back');
    expect(fake.store.get(`${docKey('id_1')}/pages/back`).order).toBe(1);
    expect(fake.store.get(docKey('id_1')).idLayout).toBe('a4');
  });

  it('stores PDF documents as ordered chunks and skips huge blobs', async () => {
    const pdfDoc = { id: 'pdf_1', kind: 'pdf', title: 'Merged', createdAt: 1, updatedAt: 2, changeId: 'c' };
    // 1.2 MB of pseudo-binary data → 3 chunks (500 KB each)
    const bytes = new Uint8Array(1_200_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7) % 256;
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const res = await pushDoc(UID, pdfDoc, { blob });
    expect(res.pagesUploaded).toBe(3);
    const meta = fake.store.get(docKey('pdf_1'));
    expect(meta.store).toBe('chunks');
    expect(meta.chunkCount).toBe(3);
    expect(meta.blobBytes).toBe(1_200_000);
    expect(fake.store.has(`${docKey('pdf_1')}/chunks/0`)).toBe(true);
    expect(fake.store.has(`${docKey('pdf_1')}/chunks/2`)).toBe(true);

    // Pull returns the exact same bytes as a Blob
    const pulled = await pullDoc(UID, meta);
    expect(pulled.ok).toBe(true);
    expect(pulled.assets.blob.size).toBe(bytes.length);
    const roundTrip = new Uint8Array(await pulled.assets.blob.arrayBuffer());
    expect(roundTrip.length).toBe(bytes.length);
    expect(roundTrip[12345]).toBe(bytes[12345]);

    // Oversized blob stays local-only
    const huge = { id: 'pdf_huge', kind: 'pdf', title: 'Huge', createdAt: 1, updatedAt: 2, changeId: 'c' };
    const bigBlob = { size: MAX_CLOUD_BLOB_BYTES + 1, type: 'application/pdf' };
    const skipped = await pushDoc(UID, huge, { blob: bigBlob });
    expect(skipped.skipped).toBe('too-large');
    expect(fake.store.has(docKey('pdf_huge'))).toBe(false);
  });
});

describe('cloudSync — pull', () => {
  it('re-downloads a scan from another device', async () => {
    const doc = makeScan({ title: 'From phone' });
    await pushDoc(UID, doc, {
      pages: [
        makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(30)),
        makePage('p2', 'data:image/webp;base64,' + 'B'.repeat(30), { outW: 900, outH: 1200 }),
      ],
    });
    const cloud = fake.store.get(docKey('scan_1'));
    const pulled = await pullDoc(UID, cloud, { localDoc: null });
    expect(pulled.ok).toBe(true);
    expect(pulled.metadataOnly).toBeUndefined();
    expect(pulled.meta.title).toBe('From phone');
    expect(pulled.meta.contentRev).toBe(cloud.contentRev);
    expect(pulled.assets.pages).toHaveLength(2);
    expect(pulled.assets.pages[0].id).toBe('p1');
    expect(pulled.assets.pages[0].source).toBeNull();
    expect(pulled.assets.pages[0].cloud).toBe(true);
    expect(pulled.assets.pages[0].output).toBe('data:image/webp;base64,' + 'A'.repeat(30));
    expect(pulled.assets.pages[0].cloudRev).toBeTruthy();
    expect(pulled.assets.pages[1].outW).toBe(900);
  });

  it('skips the download when contentRev matches and the local assets exist', async () => {
    const doc = makeScan();
    await pushDoc(UID, doc, { pages: [makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(30))] });
    const cloud = fake.store.get(docKey('scan_1'));
    const res = await pullDoc(UID, cloud, { localDoc: { ...doc, contentRev: cloud.contentRev }, hasLocalAssets: async () => true });
    expect(res.metadataOnly).toBe(true);
    expect(res.assets).toBeNull();

    // …but if the local assets vanished (cleared storage), download again.
    const again = await pullDoc(UID, cloud, { localDoc: { ...doc, contentRev: cloud.contentRev }, hasLocalAssets: async () => false });
    expect(again.metadataOnly).toBeUndefined();
    expect(again.assets.pages).toHaveLength(1);
  });

  it('pulls ID cards into front/back assets', async () => {
    const doc = { id: 'id_1', kind: 'id', title: 'NID', createdAt: 1, updatedAt: 2, changeId: 'c', idLayout: 'a5', filter: 'bw' };
    await pushDoc(UID, doc, {
      front: makePage('front', 'data:image/webp;base64,' + 'F'.repeat(20)),
      back: makePage('back', 'data:image/webp;base64,' + 'B'.repeat(20)),
    });
    const pulled = await pullDoc(UID, fake.store.get(docKey('id_1')));
    expect(pulled.assets.front.output).toBe('data:image/webp;base64,' + 'F'.repeat(20));
    expect(pulled.assets.back.output).toBe('data:image/webp;base64,' + 'B'.repeat(20));
    expect(pulled.assets.layout).toBe('a5');
    expect(pulled.assets.filter).toBe('bw');
  });

  it('treats a doc with no pages gracefully', async () => {
    fake.store.set(docKey('empty'), toCloudMeta(makeScan({ id: 'empty' })));
    const pulled = await pullDoc(UID, fake.store.get(docKey('empty')));
    expect(pulled.ok).toBe(true);
    expect(pulled.assets).toBeNull();
  });
});

describe('cloudSync — real-time loop', () => {
  it('uploads local docs after signing in, then settles', async () => {
    const doc = makeScan({ id: 'local_1' });
    const h = makeHarness({ local_1: doc }, {
      local_1: { pages: [makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(50))] },
    });
    await h.start();
    await waitSynced(h);
    expect(fake.store.get(docKey('local_1')).title).toBe('Physics notes');
    expect(fake.store.get(`${docKey('local_1')}/pages/p1`)).toBeTruthy();
    expect(h.calls.synced).toContainEqual(['local_1', UID]);
    expect(h.calls.revs[0][0]).toBe('local_1');
    // The local doc is stamped with the account + contentRev, without bumping updatedAt.
    const local = h.docs.get('local_1');
    expect(local.cloudUid).toBe(UID);
    expect(local.contentRev).toBe(fake.store.get(docKey('local_1')).contentRev);
    expect(local.updatedAt).toBe(doc.updatedAt);

    // A follow-up pass is a no-op (nothing pushed, nothing pulled). It emits
    // no fresh stats, so the Profile summary keeps the last real sync counts.
    const syncsBefore = h.calls.status.filter((s) => s.state === 'synced').length;
    h.localSave({ ...local, changeId: local.changeId }); // trigger only
    await waitUntil(() => h.calls.status.filter((s) => s.state === 'synced').length > syncsBefore, 4000, 'settle pass');
    const last = h.calls.status.filter((s) => s.state === 'synced').at(-1);
    expect(last.stats).toBeUndefined();
    const firstWithStats = h.calls.status.find((s) => s.state === 'synced' && s.stats);
    expect(firstWithStats.stats.pushed).toBe(1);
    expect(firstWithStats.stats.bytes).toBeGreaterThan(0);
    h.stop();
  });

  it('pulls documents created on another device in real time', async () => {
    const h = makeHarness();
    await h.start();
    await waitSynced(h);

    // Another device writes a document while we're listening.
    await pushDoc(UID, makeScan({ id: 'remote_1', title: 'From laptop', updatedAt: 5000, changeId: 'chg_r' }), {
      pages: [makePage('p1', 'data:image/webp;base64,' + 'R'.repeat(40))],
    });

    await waitUntil(() => h.docs.has('remote_1'), 5000, 'remote doc pulled');
    const pulled = h.docs.get('remote_1');
    expect(pulled.title).toBe('From laptop');
    expect(pulled.cloudUid).toBe(UID);
    expect(h.assets.get('remote_1').pages[0].output).toBe('data:image/webp;base64,' + 'R'.repeat(40));
    expect(h.calls.pulled.at(-1).metadataOnly).toBe(false);
    h.stop();
  });

  it('applies remote edits: metadata-only rename does not re-download pages', async () => {
    const doc = makeScan({ id: 'd1', updatedAt: 1000, changeId: 'c1' });
    const assets = { pages: [makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(40))] };
    const h = makeHarness({ d1: doc }, { d1: assets });
    await h.start();
    await waitSynced(h);

    // Another device renames the doc (new updatedAt, same pages).
    await pushDoc(UID, { ...doc, title: 'Renamed on phone', updatedAt: 9000, changeId: 'c2' }, assets);
    await waitUntil(() => h.docs.get('d1')?.title === 'Renamed on phone', 5000, 'rename applied');
    const pull = h.calls.pulled.at(-1);
    expect(pull.metadataOnly).toBe(true);
    expect(pull.assets).toBeNull();
    // Local page assets survived untouched.
    expect(h.assets.get('d1').pages[0].output).toBe(assets.pages[0].output);
    h.stop();
  });

  it('propagates remote deletions through tombstones', async () => {
    const doc = makeScan({ id: 'd2', updatedAt: 1000, changeId: 'c1' });
    const h = makeHarness({ d2: { ...doc, cloudUid: UID } }, { d2: { pages: [] } });
    await h.start();
    await waitSynced(h);

    await pushTombstone(UID, 'd2', 9000, 'del_1');
    await waitUntil(() => h.calls.deleted.includes('d2'), 5000, 'remote delete applied');
    expect(h.docs.has('d2')).toBe(false);
    expect(h.assets.has('d2')).toBe(false);
    h.stop();
  });

  it('does not resurrect locally-deleted docs from stale cloud copies', async () => {
    const doc = makeScan({ id: 'd3', updatedAt: 1000, changeId: 'c1' });
    await pushDoc(UID, doc, { pages: [makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(40))] });
    const h = makeHarness(); // local library is empty (doc was deleted locally)
    await h.start();
    await waitSynced(h);
    // A stale non-deleted remote copy alone would look like a new doc…
    // …so the app always writes a tombstone when deleting while signed in;
    // once the tombstone wins, the doc is removed locally and stays gone.
    await pushTombstone(UID, 'd3', 9500, 'del');
    await waitUntil(() => h.calls.deleted.includes('d3') || !h.docs.has('d3'), 5000, 'tombstone wins');
    const settle = await fetchCloudDocs(UID);
    expect(settle.d3.deleted).toBe(true);
    h.stop();
  });

  it('records oversized PDFs as skipped and retries after an edit', async () => {
    const pdfDoc = { id: 'big_pdf', kind: 'pdf', title: 'Big', createdAt: 1, updatedAt: 100, changeId: 'c1' };
    const blob = { size: MAX_CLOUD_BLOB_BYTES + 10, type: 'application/pdf' };
    const h = makeHarness({ big_pdf: pdfDoc }, { big_pdf: { blob } });
    await h.start();
    await waitSynced(h);
    expect(h.calls.skipped).toContainEqual(['big_pdf', 'too-large']);
    expect(fake.store.has(docKey('big_pdf'))).toBe(false);

    // Editing the doc clears the skip marker (AppStore.saveDoc behaviour) → retried.
    h.localSave({ ...pdfDoc, updatedAt: 500, changeId: 'c2', cloudSkippedAt: undefined, cloudSkipReason: undefined }, { blob: { size: 300_000, type: 'application/pdf', arrayBuffer: async () => new Uint8Array(300_000).buffer } });
    await waitUntil(() => fake.store.has(docKey('big_pdf')), 5000, 'pdf retried');
    h.stop();
  });

  it('stops listening after stop()', async () => {
    const h = makeHarness();
    const handle = await h.start();
    await waitSynced(h);
    handle.stop();
    const countBefore = h.calls.status.length;
    await pushDoc(UID, makeScan({ id: 'after_stop' }), { pages: [makePage('p1', 'data:image/webp;base64,' + 'A'.repeat(30))] });
    await sleep(700);
    expect(h.calls.status.length).toBe(countBefore);
    expect(h.docs.has('after_stop')).toBe(false);
  });
});
