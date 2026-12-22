import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { getDataBackend, getFirebasePublicConfig, isFirebaseBackend } from '../../api/_core/lib/env.js';
import { signSessionJwt, verifySessionJwt } from '../../api/_core/lib/auth.js';
import { createOAuthHandler } from '../../api/_core/oauth.js';
import { getRealtimeClientConfig } from '../../api/_core/lib/realtime.js';
import { FirestoreMindmapRepository } from '../../api/_core/lib/firestore-repo.js';
import { VersionConflictError, RepoValidationError } from '../../api/_core/lib/repo.js';

type DocData = Record<string, unknown>;

function createFakeFirestore(): Firestore {
  const store = new Map<string, Map<string, DocData>>();

  const getCol = (name: string): Map<string, DocData> => {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  };

  const makeDocRef = (colName: string, docId: string) => ({
    id: docId,
    collectionName: colName,
    async get() {
      const data = getCol(colName).get(docId);
      return {
        exists: data !== undefined,
        id: docId,
        ref: makeDocRef(colName, docId),
        data: () => (data ? structuredClone(data) : undefined),
      };
    },
    async update(patch: DocData) {
      const col = getCol(colName);
      const cur = col.get(docId);
      if (!cur) {
        throw new Error(`Document ${colName}/${docId} does not exist`);
      }
      col.set(docId, { ...cur, ...structuredClone(patch) });
    },
  });

  const makeQuery = (colName: string, filters: Array<[string, string, unknown]> = [], limitN?: number) => ({
    where(field: string, op: string, value: unknown) {
      return makeQuery(colName, [...filters, [field, op, value]], limitN);
    },
    limit(n: number) {
      return makeQuery(colName, filters, n);
    },
    async get() {
      const col = getCol(colName);
      let entries = Array.from(col.entries()).filter(([, data]) =>
        filters.every(([f, op, v]) => (op === '==' ? data[f] === v : false)),
      );
      if (limitN !== undefined) {
        entries = entries.slice(0, limitN);
      }
      const docs = entries.map(([id, data]) => ({
        id,
        exists: true,
        ref: makeDocRef(colName, id),
        data: () => structuredClone(data),
      }));
      return { docs, size: docs.length };
    },
  });

  const db = {
    collection(name: string) {
      return {
        doc: (id: string) => makeDocRef(name, id),
        where: (field: string, op: string, value: unknown) => makeQuery(name, [[field, op, value]]),
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        async get(target: { get: () => Promise<unknown> }) {
          return target.get();
        },
        set(ref: { collectionName: string; id: string }, data: DocData, opts?: { merge?: boolean }) {
          const col = getCol(ref.collectionName);
          if (opts?.merge) {
            col.set(ref.id, { ...(col.get(ref.id) ?? {}), ...structuredClone(data) });
          } else {
            col.set(ref.id, structuredClone(data));
          }
        },
        update(ref: { collectionName: string; id: string }, patch: DocData) {
          const col = getCol(ref.collectionName);
          const cur = col.get(ref.id) ?? {};
          col.set(ref.id, { ...cur, ...structuredClone(patch) });
        },
        delete(ref: { collectionName: string; id: string }) {
          getCol(ref.collectionName).delete(ref.id);
        },
      };
      return fn(tx);
    },
  };

  return db as unknown as Firestore;
}

describe('Firebase migration backend', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.ALLOWED_EMAIL = 'a.jian0629@gmail.com';
    process.env.DATA_BACKEND = 'firebase';
    process.env.FIREBASE_PROJECT_ID = 'wisemapping-personal';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('detects backend and extracts public Firebase config', () => {
    expect(getDataBackend({ DATA_BACKEND: 'firebase' })).toBe('firebase');
    expect(getDataBackend({ DATA_BACKEND: 'supabase' })).toBe('supabase');
    expect(getDataBackend({ FIREBASE_PROJECT_ID: 'demo' })).toBe('firebase');
    expect(isFirebaseBackend({ DATA_BACKEND: 'firebase' })).toBe(true);

    expect(
      getFirebasePublicConfig({
        FIREBASE_API_KEY: 'key',
        FIREBASE_AUTH_DOMAIN: 'proj.firebaseapp.com',
        FIREBASE_PROJECT_ID: 'proj',
        FIREBASE_APP_ID: '1:123:web:abc',
      }),
    ).toEqual({
      apiKey: 'key',
      authDomain: 'proj.firebaseapp.com',
      projectId: 'proj',
      appId: '1:123:web:abc',
    });
  });

  it('accepts Firebase UIDs in session JWT when firebase backend is active', async () => {
    const token = await signSessionJwt({
      uid: 'kX9AbC1234567890FirebaseUid',
      email: 'a.jian0629@gmail.com',
      name: 'JIAN',
    });
    const decoded = await verifySessionJwt(token);
    expect(decoded.uid).toBe('kX9AbC1234567890FirebaseUid');
    expect(decoded.email).toBe('a.jian0629@gmail.com');

    process.env.DATA_BACKEND = 'supabase';
    delete process.env.FIREBASE_PROJECT_ID;
    await expect(
      signSessionJwt({
        uid: 'kX9AbC1234567890FirebaseUid',
        email: 'a.jian0629@gmail.com',
        name: 'JIAN',
      }),
    ).rejects.toThrow();
  });

  it('exchanges verified allowlisted Firebase ID token for session JWT', async () => {
    const handler = createOAuthHandler({
      verifyFirebaseIdToken: async (idToken) => {
        if (idToken === 'valid-owner') {
          return {
            uid: 'fb-owner-123',
            email: 'a.jian0629@gmail.com',
            email_verified: true,
            name: 'JIAN',
            picture: 'https://example.com/avatar.png',
          };
        }
        if (idToken === 'other-user') {
          return {
            uid: 'fb-other-456',
            email: 'stranger@example.com',
            email_verified: true,
            name: 'Stranger',
          };
        }
        throw new Error('Invalid token');
      },
    });

    const okRes = await handler(
      new Request('https://example.com/api/restful/oauth2/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'valid-owner' }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { jwtToken: string; provider: string; email: string };
    expect(okBody.provider).toBe('firebase');
    expect(okBody.email).toBe('a.jian0629@gmail.com');
    const verified = await verifySessionJwt(okBody.jwtToken);
    expect(verified.uid).toBe('fb-owner-123');

    const forbiddenRes = await handler(
      new Request('https://example.com/api/restful/oauth2/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'other-user' }),
      }),
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it('returns Firestore realtime config when firebase backend is active', () => {
    const cfg = getRealtimeClientConfig('fb-owner-123', 42, {
      DATA_BACKEND: 'firebase',
      FIREBASE_API_KEY: 'key',
      FIREBASE_AUTH_DOMAIN: 'proj.firebaseapp.com',
      FIREBASE_PROJECT_ID: 'proj',
      FIREBASE_APP_ID: '1:123:web:abc',
    });
    expect(cfg).toEqual({
      provider: 'firebase',
      collection: 'map_sync',
      docId: '42',
      firebaseConfig: {
        apiKey: 'key',
        authDomain: 'proj.firebaseapp.com',
        projectId: 'proj',
        appId: '1:123:web:abc',
      },
    });
  });

  it('supports core CRUD, optimistic locking, history, labels, and folders in FirestoreMindmapRepository', async () => {
    const repo = new FirestoreMindmapRepository(createFakeFirestore());
    const user = { uid: 'fb-owner-123', email: 'a.jian0629@gmail.com', name: 'JIAN' };

    const rootFolder = await repo.createFolder(user, { name: 'Work' });
    const childFolder = await repo.createFolder(user, { name: 'Plans', parentId: rootFolder.id });

    // Cycle check
    await expect(
      repo.updateFolder(user, rootFolder.id, { parentId: childFolder.id }),
    ).rejects.toBeInstanceOf(RepoValidationError);

    const map = await repo.createMap(user, {
      title: 'Roadmap',
      description: 'Q1',
      xml: '<map><topic text="Roadmap"/></map>',
      folderId: childFolder.id,
    });
    expect(map.folderPath).toBe('Work/Plans/');

    const updated = await repo.updateDocument(user, map.id, {
      xml: '<map><topic text="Roadmap v2"/></map>',
      minor: false,
      expectedVersion: 1,
    });
    expect(updated.version).toBe(2);

    await expect(
      repo.updateDocument(user, map.id, {
        xml: '<map><topic text="Stale"/></map>',
        minor: false,
        expectedVersion: 1,
      }),
    ).rejects.toBeInstanceOf(VersionConflictError);

    const history = await repo.listHistory(user, map.id);
    expect(history).toHaveLength(1);

    const label = await repo.createLabel(user, { title: 'Priority', color: '#ff0000' });
    await repo.addLabelToMap(user, map.id, label.id);
    const filtered = await repo.listMaps(user, 'Priority');
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.labels[0]!.title).toBe('Priority');

    await repo.updateFolder(user, rootFolder.id, { name: 'Projects' });
    const renamed = await repo.getMapByPath(user, 'Projects/Plans/', 'Roadmap');
    expect(renamed.id).toBe(map.id);

    await repo.deleteFolder(user, childFolder.id);
    const movedToRoot = await repo.getMap(user, map.id);
    expect(movedToRoot.folderId).toBeNull();
    expect(movedToRoot.folderPath).toBe('');

    const stats = await repo.getOwnerXmlStats(user);
    expect(stats.mapCount).toBe(1);
    expect(stats.historyCount).toBe(1);
  });
});
