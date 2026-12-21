import { describe, it, expect } from 'vitest';
import {
  toCloudMeta,
  fromCloudMeta,
  planSync,
  isOwnedDoc,
  bytesToBase64,
  base64ToBytes,
  splitIntoChunks,
  joinChunks,
  chunkCount,
  outputRev,
  hashString,
  cloudPageToAsset,
  hydrateCloudPage,
  isHydratedCloudPage,
  defaultCloudCorners,
  friendlyAuthError,
  friendlySyncError,
  TOMBSTONE_TTL,
  CLOUD_CHUNK_BYTES,
} from '../src/lib/cloudCodec.js';

const UID = 'user_abc';

function localDoc(overrides = {}) {
  return {
    id: 'doc_1',
    kind: 'scan',
    title: 'Assignment 1',
    createdAt: 1000,
    updatedAt: 2000,
    changeId: 'chg_a',
    thumb: 'data:image/jpeg;base64,AAA',
    pageCount: 2,
    filter: 'magic',
    pdfOptions: { pageSize: 'a4' },
    ...overrides,
  };
}

function cloudDoc(doc, extra = {}) {
  return { ...toCloudMeta(doc), ...extra };
}

describe('cloudCodec — metadata codec', () => {
  it('round-trips metadata without lossy fields', () => {
    const local = localDoc({ cloudUid: UID, contentRev: 'abc' });
    const cloud = toCloudMeta(local);
    expect(cloud.deleted).toBe(false);
    expect(cloud.cloudVersion).toBe(1);
    // local-only markers are never uploaded
    expect(cloud.cloudUid).toBeUndefined();
    expect(cloud.contentRev).toBeUndefined();

    const back = fromCloudMeta(cloud);
    expect(back.id).toBe(local.id);
    expect(back.kind).toBe('scan');
    expect(back.title).toBe('Assignment 1');
    expect(back.updatedAt).toBe(2000);
    expect(back.changeId).toBe('chg_a');
    expect(back.pdfOptions).toEqual({ pageSize: 'a4' });
  });

  it('fills sensible defaults for sparse cloud docs', () => {
    const m = fromCloudMeta({ id: 'x', updatedAt: 5 });
    expect(m.kind).toBe('scan');
    expect(m.title).toBe('');
    expect(m.pageCount).toBe(0);
    expect(m.createdAt).toBe(5);
  });

  it('hashes strings deterministically', () => {
    expect(hashString('hello')).toBe(hashString('hello'));
    expect(hashString('hello')).not.toBe(hashString('hellp'));
    expect(outputRev(null)).toBe('');
    expect(outputRev('abc', 10, 20)).toBe('3:abc:10x20');
  });
});

describe('cloudCodec — binary helpers', () => {
  it('round-trips bytes through base64', () => {
    const bytes = new Uint8Array(1000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37) % 256;
    const b64 = bytesToBase64(bytes);
    const back = base64ToBytes(b64);
    expect(Array.from(back)).toEqual(Array.from(bytes));
  });

  it('splits and re-joins chunks in order', () => {
    const bytes = new Uint8Array(1234);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    const chunks = splitIntoChunks(bytes, 500);
    expect(chunks).toHaveLength(3);
    expect(chunks.map((c) => c.i)).toEqual([0, 1, 2]);
    // Shuffle before joining to prove ordering by index.
    const joined = joinChunks([chunks[2], chunks[0], chunks[1]]);
    expect(joined.length).toBe(bytes.length);
    expect(Array.from(joined)).toEqual(Array.from(bytes));
  });

  it('handles empty input', () => {
    expect(chunkCount(0)).toBe(0);
    expect(splitIntoChunks(new Uint8Array(0))).toEqual([]);
    expect(joinChunks([]).length).toBe(0);
  });

  it('splits PDF-sized payloads at the configured chunk size', () => {
    expect(chunkCount(CLOUD_CHUNK_BYTES)).toBe(1);
    expect(chunkCount(CLOUD_CHUNK_BYTES + 1)).toBe(2);
  });
});

describe('cloudCodec — ownership + planSync', () => {
  it('only lets the owning account upload a doc', () => {
    expect(isOwnedDoc(localDoc(), UID)).toBe(true);
    expect(isOwnedDoc(localDoc({ cloudUid: UID }), UID)).toBe(true);
    expect(isOwnedDoc(localDoc({ cloudUid: 'other_user' }), UID)).toBe(false);
    expect(isOwnedDoc(localDoc(), null)).toBe(false);
  });

  it('pushes new local docs and pulls new cloud docs', () => {
    const localOnly = localDoc({ id: 'local_only', updatedAt: 5000 });
    const remote = cloudDoc(localDoc({ id: 'remote_only', title: 'From phone', updatedAt: 4000 }));
    const plan = planSync({ localDocs: [localOnly], cloudDocs: { remote_only: remote }, uid: UID });
    expect(plan.pull.map((p) => p.id)).toEqual(['remote_only']);
    expect(plan.pull[0].reason).toBe('missing-local');
    expect(plan.push.map((p) => p.id)).toEqual(['local_only']);
    expect(plan.push[0].reason).toBe('new');
    expect(plan.deleteLocal).toEqual([]);
  });

  it('skips docs that already agree', () => {
    const doc = localDoc();
    const plan = planSync({ localDocs: [doc], cloudDocs: { doc_1: cloudDoc(doc) }, uid: UID });
    expect(plan.push).toEqual([]);
    expect(plan.pull).toEqual([]);
    expect(plan.deleteLocal).toEqual([]);
  });

  it('last writer wins — newer local pushes, newer remote pulls', () => {
    const localNewer = localDoc({ id: 'a', updatedAt: 3000, changeId: 'chg_2' });
    const cloudOlder = cloudDoc(localDoc({ id: 'a', updatedAt: 2000, changeId: 'chg_1' }));
    const localOlder = localDoc({ id: 'b', updatedAt: 2000, changeId: 'chg_1' });
    const cloudNewer = cloudDoc(localDoc({ id: 'b', updatedAt: 3000, changeId: 'chg_2', title: 'Renamed on PC' }));

    const plan = planSync({
      localDocs: [localNewer, localOlder],
      cloudDocs: { a: cloudOlder, b: cloudNewer },
      uid: UID,
    });
    expect(plan.push.map((p) => p.id)).toEqual(['a']);
    expect(plan.pull.map((p) => p.id)).toEqual(['b']);
    expect(plan.pull[0].cloud.title).toBe('Renamed on PC');
  });

  it('resolves same-timestamp conflicts by changeId', () => {
    const local = localDoc({ updatedAt: 2000, changeId: 'chg_2' });
    const cloud = cloudDoc(localDoc({ updatedAt: 2000, changeId: 'chg_1' }));
    const plan = planSync({ localDocs: [local], cloudDocs: { doc_1: cloud }, uid: UID });
    expect(plan.push.map((p) => p.id)).toEqual(['doc_1']);
    expect(plan.push[0].reason).toBe('local-changed');
  });

  it('propagates cloud tombstones to the local library', () => {
    const local = localDoc({ updatedAt: 2000 });
    const tomb = { id: 'doc_1', deleted: true, updatedAt: 3000, changeId: 'chg_del' };
    const plan = planSync({ localDocs: [local], cloudDocs: { doc_1: tomb }, uid: UID });
    expect(plan.deleteLocal).toEqual(['doc_1']);
    expect(plan.push).toEqual([]);
  });

  it('a newer local copy (Undo) resurrects a tombstoned doc', () => {
    const local = localDoc({ updatedAt: 4000, changeId: 'chg_undo' });
    const tomb = { id: 'doc_1', deleted: true, updatedAt: 3000 };
    const plan = planSync({ localDocs: [local], cloudDocs: { doc_1: tomb }, uid: UID });
    expect(plan.push.map((p) => p.id)).toEqual(['doc_1']);
    expect(plan.push[0].reason).toBe('resurrect');
    expect(plan.deleteLocal).toEqual([]);
  });

  it('purges tombstones only after the TTL', () => {
    const tomb = { id: 'gone', deleted: true, updatedAt: 1000 };
    const fresh = planSync({ localDocs: [], cloudDocs: { gone: tomb }, uid: UID, now: 1000 + TOMBSTONE_TTL - 1 });
    expect(fresh.deleteCloudPermanent).toEqual([]);
    const old = planSync({ localDocs: [], cloudDocs: { gone: tomb }, uid: UID, now: 1000 + TOMBSTONE_TTL + 1 });
    expect(old.deleteCloudPermanent).toEqual(['gone']);
  });

  it('leaves docs owned by a different Google account completely alone', () => {
    const foreign = localDoc({ id: 'foreign', cloudUid: 'other_user', updatedAt: 9000 });
    const cloudSameId = cloudDoc(localDoc({ id: 'foreign', updatedAt: 1000, title: 'Other account copy' }));
    const plan = planSync({ localDocs: [foreign], cloudDocs: { foreign: cloudSameId }, uid: UID });
    // neither uploaded to this account nor overwritten by it
    expect(plan.push).toEqual([]);
    expect(plan.pull).toEqual([]);
    expect(plan.deleteLocal).toEqual([]);
  });

  it('uploads docs of the same account normally', () => {
    const mine = localDoc({ id: 'mine', cloudUid: UID, updatedAt: 9000, changeId: 'chg_2' });
    const older = cloudDoc(localDoc({ id: 'mine', updatedAt: 1000, changeId: 'chg_1' }));
    const plan = planSync({ localDocs: [mine], cloudDocs: { mine: older }, uid: UID });
    expect(plan.push.map((p) => p.id)).toEqual(['mine']);
  });

  it('keeps oversized PDFs local-only until they change', () => {
    const skipped = localDoc({ id: 'big', kind: 'pdf', updatedAt: 5000, cloudSkippedAt: 5000, cloudSkipReason: 'too-large' });
    const plan = planSync({ localDocs: [skipped], cloudDocs: {}, uid: UID });
    expect(plan.push).toEqual([]);

    // Editing the doc bumps updatedAt → becomes eligible again.
    const edited = { ...skipped, updatedAt: 6000 };
    const plan2 = planSync({ localDocs: [edited], cloudDocs: {}, uid: UID });
    expect(plan2.push.map((p) => p.id)).toEqual(['big']);
  });
});

describe('cloudCodec — page hydration', () => {
  const rawPage = {
    id: 'page_1',
    role: null,
    order: 0,
    name: 'img.jpg',
    data: 'data:image/webp;base64,AAAA',
    w: 1200,
    h: 1600,
    outW: 2339,
    outH: 1654,
    filter: 'bw',
    adjust: { brightness: 5, contrast: 10, sharpness: 0 },
    rotation: 0,
    rev: 'rev_1',
  };

  it('converts a Firestore page into a local asset page', () => {
    const asset = cloudPageToAsset(rawPage);
    expect(asset.id).toBe('page_1');
    expect(asset.source).toBeNull();
    expect(asset.cloud).toBe(true);
    expect(asset.output).toBe(rawPage.data);
    expect(asset.outW).toBe(2339);
    expect(asset.cloudRev).toBe('rev_1');
    expect(asset.cloudOutRev).toBe(outputRev(rawPage.data, 2339, 1654));
    expect(asset.corners).toEqual(defaultCloudCorners());
  });

  it('hydrates a cloud page into a fully editable page', () => {
    const asset = cloudPageToAsset(rawPage);
    const hydrated = hydrateCloudPage({ ...asset, preview: asset.output });
    expect(hydrated.source).toBe(asset.output);
    expect(hydrated.srcW).toBe(2339);
    expect(hydrated.srcH).toBe(1654);
    expect(hydrated.filter).toBe('bw');
    expect(hydrated.adjust).toEqual(rawPage.adjust);
    expect(isHydratedCloudPage(hydrated)).toBe(true);
  });

  it('leaves real local pages untouched', () => {
    const localPage = { id: 'p', source: 'data:image/jpeg;base64,REAL', output: 'data:image/jpeg;base64,OUT' };
    expect(hydrateCloudPage(localPage)).toBe(localPage);
    expect(isHydratedCloudPage(localPage)).toBe(false);
  });

  it('invalidates the hydrated fast path after changing crop corners', () => {
    const hydrated = hydrateCloudPage(cloudPageToAsset(rawPage));
    expect(isHydratedCloudPage(hydrated)).toBe(true);
    const cropped = { ...hydrated, corners: hydrated.corners.map((p, i) => i === 0 ? { ...p, x: p.x + 0.1 } : p) };
    expect(isHydratedCloudPage(cropped)).toBe(false);
  });

  it('fast-path only holds while filter + adjust match the hydrated recipe', () => {
    const asset = cloudPageToAsset(rawPage);
    const hydrated = hydrateCloudPage(asset);
    expect(isHydratedCloudPage(hydrated, 'bw', rawPage.adjust)).toBe(true);
    // Changing the filter or a slider invalidates the fast path.
    expect(isHydratedCloudPage(hydrated, 'magic', rawPage.adjust)).toBe(false);
    expect(isHydratedCloudPage(hydrated, 'bw', { ...rawPage.adjust, brightness: 50 })).toBe(false);
    // Explicitly cleared marker (after an edit) also invalidates it.
    const edited = { ...hydrated, cloudHydrated: undefined };
    expect(isHydratedCloudPage(edited)).toBe(false);
  });
});

describe('cloudCodec — friendly errors', () => {
  it('maps known auth codes and stays silent on user cancel', () => {
    expect(friendlyAuthError({ code: 'auth/popup-closed-by-user' })).toBeNull();
    expect(friendlyAuthError({ code: 'auth/unauthorized-domain' })).toMatch(/Authorized domains/);
    expect(friendlyAuthError({ code: 'auth/operation-not-allowed' })).toMatch(/Sign-in method/);
    expect(friendlyAuthError({ code: 'auth/popup-blocked' })).toMatch(/popups/);
    expect(friendlyAuthError({ message: 'boom' })).toBe('boom');
  });

  it('maps sync errors to actionable messages', () => {
    expect(friendlySyncError({ code: 'permission-denied' })).toMatch(/firestore\.rules/);
    expect(friendlySyncError({ code: 'unavailable' })).toMatch(/saved on this device/);
    expect(friendlySyncError({ code: 'unauthenticated' })).toMatch(/sign in/i);
  });
});
