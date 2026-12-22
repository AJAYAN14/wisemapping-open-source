import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { getFirebaseFirestore } from './firebase.js';
import {
  NotFoundOrForbiddenError,
  RepoValidationError,
  VersionConflictError,
  type CreateFolderInput,
  type CreateLabelInput,
  type CreateMapInput,
  type DuplicateMapInput,
  type FolderDto,
  type LabelDto,
  type MindmapHistoryRecord,
  type MindmapRecord,
  type MindmapRepository,
  type MindmapWithLabels,
  type RepoUser,
  type UpdateDocumentInput,
  type UpdateFolderInput,
  type UpdateMapInput,
} from './repo.js';
import { normalizeFolderPath } from './validators.js';

export const FIRESTORE_COLLECTIONS = {
  mindmaps: 'mindmaps',
  mindmapHistory: 'mindmap_history',
  labels: 'labels',
  folders: 'folders',
  counters: 'counters',
  mapSync: 'map_sync',
} as const;

type CounterName = 'mindmaps' | 'mindmap_history' | 'labels' | 'folders';

interface FsMindmapDoc {
  id: number;
  ownerId: string;
  ownerEmail: string;
  title: string;
  description: string;
  folderId: number | null;
  folderPath: string;
  xml: string;
  properties: string;
  starred: boolean;
  version: number;
  lastModificationBy: string;
  creationTime: string;
  lastModificationTime: string;
  lastOpenTime: string;
  labelIds: number[];
}

interface FsHistoryDoc {
  id: number;
  mindmapId: number;
  ownerId: string;
  ownerEmail: string;
  xml: string;
  editorName: string;
  creationTime: string;
}

interface FsLabelDoc {
  id: number;
  ownerId: string;
  ownerEmail: string;
  title: string;
  color: string;
  parentLabelId: number | null;
  creationTime: string;
}

interface FsFolderDoc {
  id: number;
  ownerId: string;
  ownerEmail: string;
  name: string;
  parentId: number | null;
  creationTime: string;
  updatedTime: string;
}

function ownerEmailOf(user: RepoUser): string {
  return user.email.trim().toLowerCase();
}

function toMindmapRecord(doc: FsMindmapDoc): MindmapRecord {
  return {
    id: doc.id,
    ownerId: doc.ownerId,
    title: doc.title,
    description: doc.description ?? '',
    folderId: doc.folderId ?? null,
    folderPath: doc.folderPath ?? '',
    xml: doc.xml,
    properties: doc.properties ?? '{"zoom":0.8}',
    starred: Boolean(doc.starred),
    version: doc.version,
    lastModificationBy: doc.lastModificationBy ?? '',
    creationTime: doc.creationTime,
    lastModificationTime: doc.lastModificationTime,
    lastOpenTime: doc.lastOpenTime || doc.lastModificationTime,
  };
}

function toFolderDto(doc: FsFolderDoc): FolderDto {
  return {
    id: doc.id,
    name: doc.name,
    parentId: doc.parentId ?? null,
    creationTime: doc.creationTime,
    updatedTime: doc.updatedTime,
  };
}

function toLabelDto(doc: FsLabelDoc): LabelDto {
  return {
    id: doc.id,
    title: doc.title,
    color: doc.color,
  };
}

function buildFolderPathFromMap(byId: Map<number, FolderDto>, folderId: number | null): string {
  if (folderId === null) {
    return '';
  }
  const parts: string[] = [];
  const visited = new Set<number>();
  let cur: number | null = folderId;
  while (cur !== null && !visited.has(cur)) {
    visited.add(cur);
    const folder = byId.get(cur);
    if (!folder) {
      break;
    }
    parts.unshift(folder.name);
    cur = folder.parentId;
  }
  return parts.length > 0 ? `${parts.join('/')}/` : '';
}

function resolveUniqueName(baseName: string, existingNames: Set<string>, maxLen: number): string {
  if (!existingNames.has(baseName)) {
    return baseName;
  }
  let counter = 2;
  while (counter < 10000) {
    const suffix = ` (${counter})`;
    const truncatedBase = baseName.slice(0, Math.max(1, maxLen - suffix.length));
    const candidate = `${truncatedBase}${suffix}`;
    if (!existingNames.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }
  return `${baseName.slice(0, Math.max(1, maxLen - 8))}-${Date.now()}`;
}

export class FirestoreMindmapRepository implements MindmapRepository {
  private readonly dbOverride?: Firestore;

  constructor(dbOverride?: Firestore) {
    this.dbOverride = dbOverride;
  }

  private get db(): Firestore {
    return this.dbOverride ?? getFirebaseFirestore();
  }

  private async nextIdTx(tx: Transaction, name: CounterName): Promise<number> {
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.counters).doc(name);
    const snap = await tx.get(ref);
    const current = snap.exists ? Number(snap.data()?.['nextId'] ?? 1) : 1;
    const allocated = Number.isInteger(current) && current >= 1 ? current : 1;
    tx.set(ref, { nextId: allocated + 1 }, { merge: true });
    return allocated;
  }

  private async fetchOwnerLabelsMap(ownerEmail: string): Promise<Map<number, LabelDto>> {
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.labels)
      .where('ownerEmail', '==', ownerEmail)
      .get();
    const map = new Map<number, LabelDto>();
    const docs = snap.docs.map((d) => d.data() as FsLabelDoc).sort((a, b) => a.id - b.id);
    for (const doc of docs) {
      map.set(doc.id, toLabelDto(doc));
    }
    return map;
  }

  private async fetchAllFoldersTx(tx: Transaction, ownerEmail: string): Promise<FolderDto[]> {
    const snap = await tx.get(
      this.db.collection(FIRESTORE_COLLECTIONS.folders).where('ownerEmail', '==', ownerEmail),
    );
    return snap.docs
      .map((d) => toFolderDto(d.data() as FsFolderDoc))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  }

  private syncFolderPathsTx(
    tx: Transaction,
    folders: FolderDto[],
    ownerMaps: Array<{ id: number; folderId: number | null; folderPath: string }>,
  ): void {
    const byId = new Map(folders.map((f) => [f.id, f]));
    for (const mapDoc of ownerMaps) {
      const nextPath = buildFolderPathFromMap(byId, mapDoc.folderId);
      if (nextPath !== mapDoc.folderPath) {
        tx.update(this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapDoc.id)), {
          folderPath: nextPath,
        });
      }
    }
  }

  private mapWithLabels(doc: FsMindmapDoc, labelsById: Map<number, LabelDto>): MindmapWithLabels {
    const labelIds = Array.isArray(doc.labelIds) ? doc.labelIds : [];
    const labels: LabelDto[] = [];
    for (const lid of labelIds) {
      const label = labelsById.get(lid);
      if (label) {
        labels.push(label);
      }
    }
    labels.sort((a, b) => a.id - b.id);
    return {
      ...toMindmapRecord(doc),
      labels,
    };
  }

  async listMaps(user: RepoUser, filter?: string): Promise<MindmapWithLabels[]> {
    const normalizedFilter = filter?.trim() ?? '';
    if (normalizedFilter === 'shared_with_me' || normalizedFilter === 'public') {
      return [];
    }
    const ownerEmail = ownerEmailOf(user);
    const [mapsSnap, labelsById] = await Promise.all([
      this.db
        .collection(FIRESTORE_COLLECTIONS.mindmaps)
        .where('ownerEmail', '==', ownerEmail)
        .get(),
      this.fetchOwnerLabelsMap(ownerEmail),
    ]);

    let docs = mapsSnap.docs.map((d) => d.data() as FsMindmapDoc);
    if (normalizedFilter === 'starred') {
      docs = docs.filter((d) => Boolean(d.starred));
    } else if (
      normalizedFilter !== '' &&
      normalizedFilter !== 'all' &&
      normalizedFilter !== 'my_maps'
    ) {
      const targetLabel = Array.from(labelsById.values()).find((l) => l.title === normalizedFilter);
      if (!targetLabel) {
        return [];
      }
      docs = docs.filter((d) => Array.isArray(d.labelIds) && d.labelIds.includes(targetLabel.id));
    }

    docs.sort(
      (a, b) =>
        new Date(b.lastModificationTime).getTime() - new Date(a.lastModificationTime).getTime() ||
        b.id - a.id,
    );

    return docs.slice(0, 500).map((doc) => this.mapWithLabels(doc, labelsById));
  }

  async createMap(user: RepoUser, input: CreateMapInput): Promise<MindmapRecord> {
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const [foldersSnap, mapsSnap] = await Promise.all([
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.folders).where('ownerEmail', '==', ownerEmail),
        ),
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        ),
      ]);

      const folderDocs = foldersSnap.docs.map((d) => d.data() as FsFolderDoc);
      const byId = new Map(folderDocs.map((f) => [f.id, toFolderDto(f)]));
      let folderId: number | null = input.folderId ?? null;
      let folderPath = '';

      if (folderId !== null) {
        if (!byId.has(folderId)) {
          throw new NotFoundOrForbiddenError('Folder could not be found.', 'FOLDER_NOT_FOUND');
        }
        folderPath = buildFolderPathFromMap(byId, folderId);
      } else if (input.folderPath?.trim()) {
        const segments = input.folderPath
          .split('/')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        let parentId: number | null = null;
        const normalizedSegments: string[] = [];
        for (const rawSeg of segments) {
          const seg = rawSeg.slice(0, 100);
          normalizedSegments.push(seg);
          const existing = folderDocs.find(
            (f) => (f.parentId ?? null) === parentId && f.name === seg,
          );
          if (existing) {
            parentId = existing.id;
          } else {
            const newFolderId = await this.nextIdTx(tx, 'folders');
            const newFolderDoc: FsFolderDoc = {
              id: newFolderId,
              ownerId: user.uid,
              ownerEmail,
              name: seg,
              parentId,
              creationTime: now,
              updatedTime: now,
            };
            tx.set(
              this.db.collection(FIRESTORE_COLLECTIONS.folders).doc(String(newFolderId)),
              newFolderDoc,
            );
            folderDocs.push(newFolderDoc);
            parentId = newFolderId;
          }
        }
        folderId = parentId;
        folderPath = normalizedSegments.length > 0 ? `${normalizedSegments.join('/')}/` : '';
      }

      const duplicateDoc = mapsSnap.docs
        .map((d) => d.data() as FsMindmapDoc)
        .find((m) => m.title === input.title && (m.folderId ?? null) === folderId);

      if (duplicateDoc) {
        if (!input.overwrite) {
          throw new RepoValidationError(
            [],
            { title: 'You have already a map with the same name' },
            'DUPLICATE_MAP_TITLE',
          );
        }

        const histSnap = await tx.get(
          this.db
            .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
            .where('ownerEmail', '==', ownerEmail)
            .where('mindmapId', '==', duplicateDoc.id),
        );
        for (const hDoc of histSnap.docs) {
          tx.delete(hDoc.ref);
        }

        const updated: FsMindmapDoc = {
          ...duplicateDoc,
          xml: input.xml,
          description: input.description,
          properties: input.properties ?? duplicateDoc.properties,
          folderId,
          folderPath,
          lastModificationBy: user.name,
          lastModificationTime: now,
          lastOpenTime: now,
          version: duplicateDoc.version + 1,
        };
        tx.set(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(duplicateDoc.id)),
          updated,
        );
        return toMindmapRecord(updated);
      }

      const id = await this.nextIdTx(tx, 'mindmaps');
      const created: FsMindmapDoc = {
        id,
        ownerId: user.uid,
        ownerEmail,
        title: input.title,
        description: input.description,
        folderId,
        folderPath,
        xml: input.xml,
        properties: input.properties ?? '{"zoom":0.8}',
        starred: false,
        version: 1,
        lastModificationBy: user.name,
        creationTime: now,
        lastModificationTime: now,
        lastOpenTime: now,
        labelIds: [],
      };
      tx.set(this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(id)), created);
      return toMindmapRecord(created);
    });
  }

  async getMap(user: RepoUser, mapId: number): Promise<MindmapWithLabels> {
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .doc(String(mapId))
      .get();
    const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
    if (!doc || doc.ownerEmail !== ownerEmail) {
      throw new NotFoundOrForbiddenError();
    }
    const labelsById = await this.fetchOwnerLabelsMap(ownerEmail);
    return this.mapWithLabels(doc, labelsById);
  }

  async getMapByPath(user: RepoUser, folderPath: string, title: string): Promise<MindmapWithLabels> {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      throw new NotFoundOrForbiddenError();
    }
    const normalizedPath = normalizeFolderPath(folderPath);
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .where('ownerEmail', '==', ownerEmail)
      .where('folderPath', '==', normalizedPath)
      .where('title', '==', normalizedTitle)
      .limit(1)
      .get();
    const doc = snap.docs[0]?.data() as FsMindmapDoc | undefined;
    if (!doc) {
      throw new NotFoundOrForbiddenError();
    }
    const labelsById = await this.fetchOwnerLabelsMap(ownerEmail);
    return this.mapWithLabels(doc, labelsById);
  }

  async touchLastOpenTime(user: RepoUser, mapId: number): Promise<string> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    const now = new Date().toISOString();
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      tx.update(ref, { lastOpenTime: now });
    });
    return now;
  }

  async getMapMetadataById(
    user: RepoUser,
    mapId: number,
    touchLastOpenTime: boolean,
  ): Promise<MindmapRecord> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    if (!touchLastOpenTime) {
      const snap = await ref.get();
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      return toMindmapRecord(doc);
    }
    const now = new Date().toISOString();
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      tx.update(ref, { lastOpenTime: now });
      return toMindmapRecord({ ...doc, lastOpenTime: now });
    });
  }

  async getMapMetadataByPath(
    user: RepoUser,
    folderPath: string,
    title: string,
    touchLastOpenTime: boolean,
  ): Promise<MindmapRecord> {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      throw new NotFoundOrForbiddenError();
    }
    const normalizedPath = normalizeFolderPath(folderPath);
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .where('ownerEmail', '==', ownerEmail)
      .where('folderPath', '==', normalizedPath)
      .where('title', '==', normalizedTitle)
      .limit(1)
      .get();
    const docSnap = snap.docs[0];
    if (!docSnap) {
      throw new NotFoundOrForbiddenError();
    }
    const doc = docSnap.data() as FsMindmapDoc;
    if (!touchLastOpenTime) {
      return toMindmapRecord(doc);
    }
    const now = new Date().toISOString();
    await docSnap.ref.update({ lastOpenTime: now });
    return toMindmapRecord({ ...doc, lastOpenTime: now });
  }

  async getMapXml(user: RepoUser, mapId: number): Promise<{ xml: string; version: number }> {
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .doc(String(mapId))
      .get();
    const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
    if (!doc || doc.ownerEmail !== ownerEmail) {
      throw new NotFoundOrForbiddenError();
    }
    return { xml: doc.xml, version: doc.version };
  }

  async getMapSyncState(
    user: RepoUser,
    mapId: number,
  ): Promise<{ version: number; lastModificationTime: string }> {
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .doc(String(mapId))
      .get();
    const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
    if (!doc || doc.ownerEmail !== ownerEmail) {
      throw new NotFoundOrForbiddenError();
    }
    return {
      version: doc.version,
      lastModificationTime: doc.lastModificationTime,
    };
  }

  async updateDocument(
    user: RepoUser,
    mapId: number,
    input: UpdateDocumentInput,
  ): Promise<{ version: number; lastModificationTime: string }> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      if (input.expectedVersion !== undefined && doc.version !== input.expectedVersion) {
        throw new VersionConflictError(doc.version);
      }

      const nextVersion = doc.version + 1;
      tx.update(ref, {
        xml: input.xml,
        ...(input.properties !== undefined ? { properties: input.properties } : {}),
        lastModificationBy: user.name,
        lastModificationTime: now,
        version: nextVersion,
      });

      if (!input.minor) {
        const histId = await this.nextIdTx(tx, 'mindmap_history');
        const histDoc: FsHistoryDoc = {
          id: histId,
          mindmapId: mapId,
          ownerId: user.uid,
          ownerEmail,
          xml: input.xml,
          editorName: user.name,
          creationTime: now,
        };
        tx.set(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmapHistory).doc(String(histId)),
          histDoc,
        );
      }

      return { version: nextVersion, lastModificationTime: now };
    });
  }

  async updateMap(
    user: RepoUser,
    mapId: number,
    input: UpdateMapInput,
  ): Promise<{ version: number; lastModificationTime: string }> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }

      if (input.title !== undefined) {
        const mapsSnap = await tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        );
        const dup = mapsSnap.docs
          .map((d) => d.data() as FsMindmapDoc)
          .find(
            (m) =>
              m.id !== mapId &&
              m.title === input.title &&
              (m.folderId ?? null) === (doc.folderId ?? null),
          );
        if (dup) {
          throw new RepoValidationError(
            [],
            { title: 'You have already a map with the same name' },
            'DUPLICATE_MAP_TITLE',
          );
        }
      }

      if (input.expectedVersion !== undefined && doc.version !== input.expectedVersion) {
        throw new VersionConflictError(doc.version);
      }

      const nextVersion = doc.version + 1;
      const nextXml = input.xml ?? doc.xml;
      tx.update(ref, {
        xml: nextXml,
        ...(input.properties !== undefined ? { properties: input.properties } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        lastModificationBy: user.name,
        lastModificationTime: now,
        version: nextVersion,
      });

      if (!input.minor) {
        const histId = await this.nextIdTx(tx, 'mindmap_history');
        const histDoc: FsHistoryDoc = {
          id: histId,
          mindmapId: mapId,
          ownerId: user.uid,
          ownerEmail,
          xml: nextXml,
          editorName: user.name,
          creationTime: now,
        };
        tx.set(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmapHistory).doc(String(histId)),
          histDoc,
        );
      }

      return { version: nextVersion, lastModificationTime: now };
    });
  }

  async updateTitle(user: RepoUser, mapId: number, title: string): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    const now = new Date().toISOString();

    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      const mapsSnap = await tx.get(
        this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
      );
      const dup = mapsSnap.docs
        .map((d) => d.data() as FsMindmapDoc)
        .find(
          (m) =>
            m.id !== mapId &&
            m.title === title &&
            (m.folderId ?? null) === (doc.folderId ?? null),
        );
      if (dup) {
        throw new RepoValidationError(
          [],
          { title: 'You have already a map with the same name' },
          'DUPLICATE_MAP_TITLE',
        );
      }
      tx.update(ref, {
        title,
        lastModificationBy: user.name,
        lastModificationTime: now,
      });
    });
  }

  async updateDescription(user: RepoUser, mapId: number, description: string): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    const now = new Date().toISOString();
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      tx.update(ref, {
        description,
        lastModificationBy: user.name,
        lastModificationTime: now,
      });
    });
  }

  async getStarred(user: RepoUser, mapId: number): Promise<boolean> {
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .doc(String(mapId))
      .get();
    const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
    if (!doc || doc.ownerEmail !== ownerEmail) {
      throw new NotFoundOrForbiddenError();
    }
    return Boolean(doc.starred);
  }

  async updateStarred(user: RepoUser, mapId: number, starred: boolean): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      tx.update(ref, { starred });
    });
  }

  async assertMapOwned(user: RepoUser, mapId: number): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmaps)
      .doc(String(mapId))
      .get();
    const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
    if (!doc || doc.ownerEmail !== ownerEmail) {
      throw new NotFoundOrForbiddenError();
    }
  }

  async duplicateMap(
    user: RepoUser,
    sourceMapId: number,
    input: DuplicateMapInput,
  ): Promise<MindmapRecord> {
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const sourceRef = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(sourceMapId));
      const [sourceSnap, mapsSnap] = await Promise.all([
        tx.get(sourceRef),
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        ),
      ]);
      const source = sourceSnap.exists ? (sourceSnap.data() as FsMindmapDoc) : undefined;
      if (!source || source.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      const folderId = source.folderId ?? null;
      const dup = mapsSnap.docs
        .map((d) => d.data() as FsMindmapDoc)
        .find((m) => m.title === input.title && (m.folderId ?? null) === folderId);
      if (dup) {
        throw new RepoValidationError(
          [],
          { title: 'You have already a map with the same name' },
          'DUPLICATE_MAP_TITLE',
        );
      }

      const id = await this.nextIdTx(tx, 'mindmaps');
      const created: FsMindmapDoc = {
        id,
        ownerId: user.uid,
        ownerEmail,
        title: input.title,
        description: input.description ?? source.description ?? '',
        folderId,
        folderPath: source.folderPath ?? '',
        xml: source.xml,
        properties: source.properties ?? '{"zoom":0.8}',
        starred: false,
        version: 1,
        lastModificationBy: user.name,
        creationTime: now,
        lastModificationTime: now,
        lastOpenTime: now,
        labelIds: [],
      };
      tx.set(this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(id)), created);
      return toMindmapRecord(created);
    });
  }

  async deleteMap(user: RepoUser, mapId: number): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    await this.db.runTransaction(async (tx) => {
      const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      const histSnap = await tx.get(
        this.db
          .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
          .where('ownerEmail', '==', ownerEmail)
          .where('mindmapId', '==', mapId),
      );
      for (const hDoc of histSnap.docs) {
        tx.delete(hDoc.ref);
      }
      tx.delete(ref);
      tx.delete(this.db.collection(FIRESTORE_COLLECTIONS.mapSync).doc(String(mapId)));
    });
  }

  async deleteMapsBatch(user: RepoUser, mapIds: number[]): Promise<void> {
    const uniqueIds = Array.from(new Set(mapIds));
    if (uniqueIds.length === 0) {
      return;
    }
    const ownerEmail = ownerEmailOf(user);
    await this.db.runTransaction(async (tx) => {
      const mapRefs = uniqueIds.map((id) =>
        this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(id)),
      );
      const mapSnaps = await Promise.all(mapRefs.map((ref) => tx.get(ref)));
      for (const snap of mapSnaps) {
        const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
        if (!doc || doc.ownerEmail !== ownerEmail) {
          throw new NotFoundOrForbiddenError('One or more maps could not be found.');
        }
      }
      const histSnap = await tx.get(
        this.db
          .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
          .where('ownerEmail', '==', ownerEmail),
      );
      const targetSet = new Set(uniqueIds);
      for (const hDoc of histSnap.docs) {
        const hData = hDoc.data() as FsHistoryDoc;
        if (targetSet.has(hData.mindmapId)) {
          tx.delete(hDoc.ref);
        }
      }
      for (const ref of mapRefs) {
        tx.delete(ref);
      }
      for (const id of uniqueIds) {
        tx.delete(this.db.collection(FIRESTORE_COLLECTIONS.mapSync).doc(String(id)));
      }
    });
  }

  async listHistory(user: RepoUser, mapId: number): Promise<MindmapHistoryRecord[]> {
    const ownerEmail = ownerEmailOf(user);
    await this.assertMapOwned(user, mapId);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
      .where('ownerEmail', '==', ownerEmail)
      .where('mindmapId', '==', mapId)
      .get();
    return snap.docs
      .map((d) => d.data() as FsHistoryDoc)
      .sort(
        (a, b) =>
          new Date(b.creationTime).getTime() - new Date(a.creationTime).getTime() || b.id - a.id,
      )
      .map((doc) => ({
        id: doc.id,
        mindmapId: doc.mindmapId,
        xml: doc.xml,
        editorName: doc.editorName,
        creationTime: doc.creationTime,
      }));
  }

  async getHistoryXml(user: RepoUser, mapId: number, historyId: number): Promise<string> {
    const ownerEmail = ownerEmailOf(user);
    await this.assertMapOwned(user, mapId);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
      .doc(String(historyId))
      .get();
    const doc = snap.exists ? (snap.data() as FsHistoryDoc) : undefined;
    if (!doc || doc.ownerEmail !== ownerEmail || doc.mindmapId !== mapId) {
      throw new RepoValidationError(['History entry could not be found.'], {}, 'HISTORY_NOT_FOUND');
    }
    return doc.xml;
  }

  async revertHistory(
    user: RepoUser,
    mapId: number,
    historyId: number | 'latest',
  ): Promise<{ version: number }> {
    const ownerEmail = ownerEmailOf(user);
    const ref = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsMindmapDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }

      if (historyId === 'latest') {
        const histSnap = await tx.get(
          this.db
            .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
            .where('ownerEmail', '==', ownerEmail)
            .where('mindmapId', '==', mapId),
        );
        const latest = histSnap.docs
          .map((d) => d.data() as FsHistoryDoc)
          .sort(
            (a, b) =>
              new Date(b.creationTime).getTime() - new Date(a.creationTime).getTime() ||
              b.id - a.id,
          )[0];
        if (!latest) {
          return { version: doc.version };
        }
        const nextVersion = doc.version + 1;
        tx.update(ref, {
          xml: latest.xml,
          lastModificationBy: user.name,
          lastModificationTime: now,
          version: nextVersion,
        });
        return { version: nextVersion };
      }

      const histRef = this.db
        .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
        .doc(String(historyId));
      const histSnap = await tx.get(histRef);
      const hist = histSnap.exists ? (histSnap.data() as FsHistoryDoc) : undefined;
      if (!hist || hist.ownerEmail !== ownerEmail || hist.mindmapId !== mapId) {
        throw new RepoValidationError(
          ['History entry could not be found.'],
          {},
          'HISTORY_NOT_FOUND',
        );
      }

      const nextVersion = doc.version + 1;
      tx.update(ref, {
        xml: hist.xml,
        lastModificationBy: user.name,
        lastModificationTime: now,
        version: nextVersion,
      });

      const newHistId = await this.nextIdTx(tx, 'mindmap_history');
      const newHistDoc: FsHistoryDoc = {
        id: newHistId,
        mindmapId: mapId,
        ownerId: user.uid,
        ownerEmail,
        xml: hist.xml,
        editorName: user.name,
        creationTime: now,
      };
      tx.set(
        this.db.collection(FIRESTORE_COLLECTIONS.mindmapHistory).doc(String(newHistId)),
        newHistDoc,
      );

      return { version: nextVersion };
    });
  }

  async listLabels(user: RepoUser): Promise<LabelDto[]> {
    const map = await this.fetchOwnerLabelsMap(ownerEmailOf(user));
    return Array.from(map.values()).sort((a, b) => a.id - b.id);
  }

  async createLabel(user: RepoUser, input: CreateLabelInput): Promise<LabelDto> {
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(
        this.db.collection(FIRESTORE_COLLECTIONS.labels).where('ownerEmail', '==', ownerEmail),
      );
      const dup = snap.docs
        .map((d) => d.data() as FsLabelDoc)
        .find((l) => l.title === input.title);
      if (dup) {
        throw new RepoValidationError(
          [],
          { title: 'There is already a label with the same name' },
          'DUPLICATE_LABEL_TITLE',
        );
      }

      const id = await this.nextIdTx(tx, 'labels');
      const doc: FsLabelDoc = {
        id,
        ownerId: user.uid,
        ownerEmail,
        title: input.title,
        color: input.color,
        parentLabelId: input.parentLabelId ?? null,
        creationTime: now,
      };
      tx.set(this.db.collection(FIRESTORE_COLLECTIONS.labels).doc(String(id)), doc);
      return toLabelDto(doc);
    });
  }

  async deleteLabel(user: RepoUser, labelId: number): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    await this.db.runTransaction(async (tx) => {
      const ref = this.db.collection(FIRESTORE_COLLECTIONS.labels).doc(String(labelId));
      const snap = await tx.get(ref);
      const doc = snap.exists ? (snap.data() as FsLabelDoc) : undefined;
      if (!doc || doc.ownerEmail !== ownerEmail) {
        throw new RepoValidationError(
          ['Label could not be found.'],
          {},
          'LABEL_CAN_NOT_BE_FOUND',
        );
      }
      const mapsSnap = await tx.get(
        this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
      );
      for (const mDoc of mapsSnap.docs) {
        const m = mDoc.data() as FsMindmapDoc;
        if (Array.isArray(m.labelIds) && m.labelIds.includes(labelId)) {
          tx.update(mDoc.ref, {
            labelIds: m.labelIds.filter((id) => id !== labelId),
          });
        }
      }
      tx.delete(ref);
    });
  }

  async addLabelToMap(user: RepoUser, mapId: number, labelId: number): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    await this.db.runTransaction(async (tx) => {
      const labelRef = this.db.collection(FIRESTORE_COLLECTIONS.labels).doc(String(labelId));
      const mapRef = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
      const [labelSnap, mapSnap] = await Promise.all([tx.get(labelRef), tx.get(mapRef)]);
      const labelDoc = labelSnap.exists ? (labelSnap.data() as FsLabelDoc) : undefined;
      if (!labelDoc || labelDoc.ownerEmail !== ownerEmail) {
        throw new RepoValidationError(
          ['Label could not be found.'],
          {},
          'LABEL_CAN_NOT_BE_FOUND',
        );
      }
      const mapDoc = mapSnap.exists ? (mapSnap.data() as FsMindmapDoc) : undefined;
      if (!mapDoc || mapDoc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      const currentIds = Array.isArray(mapDoc.labelIds) ? mapDoc.labelIds : [];
      if (!currentIds.includes(labelId)) {
        tx.update(mapRef, { labelIds: [...currentIds, labelId] });
      }
    });
  }

  async removeLabelFromMap(user: RepoUser, mapId: number, labelId: number): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    await this.db.runTransaction(async (tx) => {
      const labelRef = this.db.collection(FIRESTORE_COLLECTIONS.labels).doc(String(labelId));
      const mapRef = this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(mapId));
      const [labelSnap, mapSnap] = await Promise.all([tx.get(labelRef), tx.get(mapRef)]);
      const labelDoc = labelSnap.exists ? (labelSnap.data() as FsLabelDoc) : undefined;
      if (!labelDoc || labelDoc.ownerEmail !== ownerEmail) {
        throw new RepoValidationError(
          ['Label could not be found.'],
          {},
          'LABEL_CAN_NOT_BE_FOUND',
        );
      }
      const mapDoc = mapSnap.exists ? (mapSnap.data() as FsMindmapDoc) : undefined;
      if (!mapDoc || mapDoc.ownerEmail !== ownerEmail) {
        throw new NotFoundOrForbiddenError();
      }
      const currentIds = Array.isArray(mapDoc.labelIds) ? mapDoc.labelIds : [];
      if (currentIds.includes(labelId)) {
        tx.update(mapRef, { labelIds: currentIds.filter((id) => id !== labelId) });
      }
    });
  }

  async listFolders(user: RepoUser): Promise<FolderDto[]> {
    const ownerEmail = ownerEmailOf(user);
    const snap = await this.db
      .collection(FIRESTORE_COLLECTIONS.folders)
      .where('ownerEmail', '==', ownerEmail)
      .get();
    return snap.docs
      .map((d) => toFolderDto(d.data() as FsFolderDoc))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  }

  async createFolder(user: RepoUser, input: CreateFolderInput): Promise<FolderDto> {
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const folders = await this.fetchAllFoldersTx(tx, ownerEmail);
      const parentId = input.parentId ?? null;
      if (parentId !== null && !folders.some((f) => f.id === parentId)) {
        throw new NotFoundOrForbiddenError(
          'Parent folder could not be found.',
          'FOLDER_NOT_FOUND',
        );
      }
      if (folders.some((f) => f.parentId === parentId && f.name === input.name)) {
        throw new RepoValidationError(
          [],
          { name: '同级目录下已存在同名文件夹。' },
          'DUPLICATE_FOLDER_NAME',
        );
      }

      const id = await this.nextIdTx(tx, 'folders');
      const doc: FsFolderDoc = {
        id,
        ownerId: user.uid,
        ownerEmail,
        name: input.name,
        parentId,
        creationTime: now,
        updatedTime: now,
      };
      tx.set(this.db.collection(FIRESTORE_COLLECTIONS.folders).doc(String(id)), doc);
      return toFolderDto(doc);
    });
  }

  async updateFolder(
    user: RepoUser,
    folderId: number,
    input: UpdateFolderInput,
  ): Promise<FolderDto> {
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    return this.db.runTransaction(async (tx) => {
      const [folders, mapsSnap] = await Promise.all([
        this.fetchAllFoldersTx(tx, ownerEmail),
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        ),
      ]);
      const byId = new Map(folders.map((f) => [f.id, f]));
      const existing = byId.get(folderId);
      if (!existing) {
        throw new NotFoundOrForbiddenError('Folder could not be found.', 'FOLDER_NOT_FOUND');
      }

      const nextName = input.name !== undefined ? input.name : existing.name;
      const nextParentId = input.parentId !== undefined ? input.parentId : existing.parentId;

      if (nextParentId !== null) {
        if (!byId.has(nextParentId)) {
          throw new NotFoundOrForbiddenError(
            'Parent folder could not be found.',
            'FOLDER_NOT_FOUND',
          );
        }
        const visited = new Set<number>();
        let cur: number | null = nextParentId;
        while (cur !== null && !visited.has(cur)) {
          if (cur === folderId) {
            throw new RepoValidationError(
              ['不能将文件夹移动到自身或其子文件夹下。'],
              { parentId: '不能将文件夹移动到自身或其子文件夹下。' },
              'FOLDER_CYCLE',
            );
          }
          visited.add(cur);
          cur = byId.get(cur)?.parentId ?? null;
        }
      }

      if (
        folders.some(
          (f) => f.id !== folderId && f.parentId === nextParentId && f.name === nextName,
        )
      ) {
        throw new RepoValidationError(
          [],
          { name: '同级目录下已存在同名文件夹。' },
          'DUPLICATE_FOLDER_NAME',
        );
      }

      const updated: FolderDto = {
        ...existing,
        name: nextName,
        parentId: nextParentId,
        updatedTime: now,
      };
      tx.update(this.db.collection(FIRESTORE_COLLECTIONS.folders).doc(String(folderId)), {
        name: nextName,
        parentId: nextParentId,
        updatedTime: now,
      });

      const nextFolders = folders.map((f) => (f.id === folderId ? updated : f));
      const ownerMaps = mapsSnap.docs.map((d) => {
        const m = d.data() as FsMindmapDoc;
        return { id: m.id, folderId: m.folderId ?? null, folderPath: m.folderPath ?? '' };
      });
      this.syncFolderPathsTx(tx, nextFolders, ownerMaps);
      return updated;
    });
  }

  async moveFoldersToFolder(
    user: RepoUser,
    folderIds: number[],
    parentId: number | null,
  ): Promise<void> {
    const uniqueIds = Array.from(new Set(folderIds));
    if (uniqueIds.length === 0) {
      return;
    }
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    await this.db.runTransaction(async (tx) => {
      const [folders, mapsSnap] = await Promise.all([
        this.fetchAllFoldersTx(tx, ownerEmail),
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        ),
      ]);
      const byId = new Map(folders.map((f) => [f.id, f]));
      const movingFolders: FolderDto[] = [];
      for (const folderId of uniqueIds) {
        const existing = byId.get(folderId);
        if (!existing) {
          throw new NotFoundOrForbiddenError('Folder could not be found.', 'FOLDER_NOT_FOUND');
        }
        movingFolders.push(existing);
      }

      const movingSet = new Set(uniqueIds);
      if (parentId !== null) {
        if (!byId.has(parentId)) {
          throw new NotFoundOrForbiddenError(
            'Parent folder could not be found.',
            'FOLDER_NOT_FOUND',
          );
        }
        const visited = new Set<number>();
        let cur: number | null = parentId;
        while (cur !== null && !visited.has(cur)) {
          if (movingSet.has(cur)) {
            throw new RepoValidationError(
              ['不能将文件夹移动到自身或其子文件夹下。'],
              { parentId: '不能将文件夹移动到自身或其子文件夹下。' },
              'FOLDER_CYCLE',
            );
          }
          visited.add(cur);
          cur = byId.get(cur)?.parentId ?? null;
        }
      }

      const occupiedNames = new Set(
        folders
          .filter((f) => f.parentId === parentId && !movingSet.has(f.id))
          .map((f) => f.name),
      );
      for (const folder of movingFolders) {
        if (occupiedNames.has(folder.name)) {
          throw new RepoValidationError(
            [`目标目录下已存在同名文件夹“${folder.name}”。`],
            { name: `目标目录下已存在同名文件夹“${folder.name}”。` },
            'DUPLICATE_FOLDER_NAME',
          );
        }
        occupiedNames.add(folder.name);
      }

      for (const id of uniqueIds) {
        tx.update(this.db.collection(FIRESTORE_COLLECTIONS.folders).doc(String(id)), {
          parentId,
          updatedTime: now,
        });
      }

      const nextFolders = folders.map((f) =>
        movingSet.has(f.id) ? { ...f, parentId, updatedTime: now } : f,
      );
      const ownerMaps = mapsSnap.docs.map((d) => {
        const m = d.data() as FsMindmapDoc;
        return { id: m.id, folderId: m.folderId ?? null, folderPath: m.folderPath ?? '' };
      });
      this.syncFolderPathsTx(tx, nextFolders, ownerMaps);
    });
  }

  async deleteFolder(user: RepoUser, folderId: number): Promise<void> {
    const ownerEmail = ownerEmailOf(user);
    const now = new Date().toISOString();

    await this.db.runTransaction(async (tx) => {
      const [folders, mapsSnap] = await Promise.all([
        this.fetchAllFoldersTx(tx, ownerEmail),
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        ),
      ]);
      const target = folders.find((f) => f.id === folderId);
      if (!target) {
        throw new NotFoundOrForbiddenError('Folder could not be found.', 'FOLDER_NOT_FOUND');
      }

      const rootFolderNames = new Set(
        folders.filter((f) => f.parentId === null && f.id !== folderId).map((f) => f.name),
      );
      const updatedFolders: FolderDto[] = [];
      for (const f of folders) {
        if (f.id === folderId) {
          continue;
        }
        if (f.parentId === folderId) {
          const resolvedName = resolveUniqueName(f.name, rootFolderNames, 100);
          rootFolderNames.add(resolvedName);
          tx.update(this.db.collection(FIRESTORE_COLLECTIONS.folders).doc(String(f.id)), {
            parentId: null,
            name: resolvedName,
            updatedTime: now,
          });
          updatedFolders.push({ ...f, parentId: null, name: resolvedName, updatedTime: now });
        } else {
          updatedFolders.push(f);
        }
      }

      const allMaps = mapsSnap.docs.map((d) => d.data() as FsMindmapDoc);
      const rootMapTitles = new Set(
        allMaps.filter((m) => (m.folderId ?? null) === null).map((m) => m.title),
      );
      const nextMaps = allMaps
        .sort((a, b) => a.id - b.id)
        .map((m) => {
          if ((m.folderId ?? null) === folderId) {
            const resolvedTitle = resolveUniqueName(m.title, rootMapTitles, 512);
            rootMapTitles.add(resolvedTitle);
            tx.update(this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(m.id)), {
              folderId: null,
              folderPath: '',
              title: resolvedTitle,
            });
            return { id: m.id, folderId: null, folderPath: '' };
          }
          return { id: m.id, folderId: m.folderId ?? null, folderPath: m.folderPath ?? '' };
        });

      tx.delete(this.db.collection(FIRESTORE_COLLECTIONS.folders).doc(String(folderId)));
      this.syncFolderPathsTx(tx, updatedFolders, nextMaps);
    });
  }

  async moveMapsToFolder(
    user: RepoUser,
    mapIds: number[],
    folderId: number | null,
  ): Promise<void> {
    const uniqueIds = Array.from(new Set(mapIds));
    if (uniqueIds.length === 0) {
      return;
    }
    const ownerEmail = ownerEmailOf(user);

    await this.db.runTransaction(async (tx) => {
      const [folders, mapsSnap] = await Promise.all([
        this.fetchAllFoldersTx(tx, ownerEmail),
        tx.get(
          this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', ownerEmail),
        ),
      ]);
      const byId = new Map(folders.map((f) => [f.id, f]));
      let targetFolderPath = '';
      if (folderId !== null) {
        if (!byId.has(folderId)) {
          throw new NotFoundOrForbiddenError(
            'Target folder could not be found.',
            'FOLDER_NOT_FOUND',
          );
        }
        targetFolderPath = buildFolderPathFromMap(byId, folderId);
      }

      const allMaps = mapsSnap.docs.map((d) => d.data() as FsMindmapDoc);
      const mapById = new Map(allMaps.map((m) => [m.id, m]));
      const mapsToMove: FsMindmapDoc[] = [];
      for (const id of uniqueIds) {
        const found = mapById.get(id);
        if (!found) {
          throw new NotFoundOrForbiddenError('One or more maps could not be found.');
        }
        mapsToMove.push(found);
      }

      const movingIdSet = new Set(uniqueIds);
      const occupiedTitles = new Set(
        allMaps
          .filter((m) => (m.folderId ?? null) === folderId && !movingIdSet.has(m.id))
          .map((m) => m.title),
      );
      for (const mapDoc of mapsToMove) {
        if (occupiedTitles.has(mapDoc.title)) {
          throw new RepoValidationError(
            [`目标文件夹中已存在同名导图“${mapDoc.title}”。`],
            { title: `目标文件夹中已存在同名导图“${mapDoc.title}”。` },
            'DUPLICATE_MAP_TITLE',
          );
        }
        occupiedTitles.add(mapDoc.title);
      }

      for (const id of uniqueIds) {
        tx.update(this.db.collection(FIRESTORE_COLLECTIONS.mindmaps).doc(String(id)), {
          folderId,
          folderPath: targetFolderPath,
        });
      }
    });
  }

  async listAllXmlForOwner(user: RepoUser): Promise<string[]> {
    const ownerEmail = ownerEmailOf(user);
    const [mapsSnap, histSnap] = await Promise.all([
      this.db
        .collection(FIRESTORE_COLLECTIONS.mindmaps)
        .where('ownerEmail', '==', ownerEmail)
        .get(),
      this.db
        .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
        .where('ownerEmail', '==', ownerEmail)
        .get(),
    ]);
    return [
      ...mapsSnap.docs.map((d) => String((d.data() as FsMindmapDoc).xml ?? '')),
      ...histSnap.docs.map((d) => String((d.data() as FsHistoryDoc).xml ?? '')),
    ];
  }

  async getOwnerXmlStats(user: RepoUser): Promise<{
    mapCount: number;
    historyCount: number;
    totalXmlBytes: number;
    mapsWithInlineImages: number;
  }> {
    const ownerEmail = ownerEmailOf(user);
    const [mapsSnap, histSnap] = await Promise.all([
      this.db
        .collection(FIRESTORE_COLLECTIONS.mindmaps)
        .where('ownerEmail', '==', ownerEmail)
        .get(),
      this.db
        .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
        .where('ownerEmail', '==', ownerEmail)
        .get(),
    ]);
    let totalXmlBytes = 0;
    let mapsWithInlineImages = 0;
    for (const d of mapsSnap.docs) {
      const xml = String((d.data() as FsMindmapDoc).xml ?? '');
      totalXmlBytes += Buffer.byteLength(xml, 'utf8');
      if (xml.includes('data:image')) {
        mapsWithInlineImages += 1;
      }
    }
    for (const d of histSnap.docs) {
      const xml = String((d.data() as FsHistoryDoc).xml ?? '');
      totalXmlBytes += Buffer.byteLength(xml, 'utf8');
    }
    return {
      mapCount: mapsSnap.size,
      historyCount: histSnap.size,
      totalXmlBytes,
      mapsWithInlineImages,
    };
  }
}
