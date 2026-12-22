import fs from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';

config({ path: '.env.local', override: true });

import { closeDbPool, getDbPool } from '../api/_core/lib/db.js';
import { assertNotNemoTarget, getAllowedEmail } from '../api/_core/lib/env.js';
import { getFirebaseFirestore } from '../api/_core/lib/firebase.js';
import { FIRESTORE_COLLECTIONS } from '../api/_core/lib/firestore-repo.js';

interface BackupPayload {
  exportedAt: string;
  ownerEmail: string;
  folders: Array<{
    id: number;
    owner_id: string;
    name: string;
    parent_id: number | null;
    creation_time: string;
    updated_time: string;
  }>;
  labels: Array<{
    id: number;
    owner_id: string;
    title: string;
    color: string;
    parent_label_id: number | null;
    creation_time: string;
  }>;
  mindmap_labels: Array<{
    mindmap_id: number;
    label_id: number;
    owner_id: string;
  }>;
  mindmaps: Array<{
    id: number;
    owner_id: string;
    title: string;
    description: string;
    folder_id: number | null;
    folder_path: string;
    xml: string;
    properties: string;
    starred: boolean;
    version: number;
    last_modification_by: string;
    creation_time: string;
    last_modification_time: string;
    last_open_time: string;
  }>;
  mindmap_history: Array<{
    id: number;
    mindmap_id: number;
    owner_id: string;
    xml: string;
    editor_name: string;
    creation_time: string;
  }>;
}

function toInt(val: string | number): number {
  return typeof val === 'number' ? val : Number.parseInt(val, 10);
}

function toIso(val: Date | string | null | undefined): string {
  if (!val) {
    return new Date().toISOString();
  }
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function exportFromSupabaseReadOnly(ownerEmail: string): Promise<BackupPayload> {
  assertNotNemoTarget();
  const pool = getDbPool();
  const client = await pool.connect();

  try {
    // Strictly READ ONLY transaction: mathematically guarantees zero mutations on Supabase.
    await client.query('BEGIN READ ONLY');

    const [foldersRes, labelsRes, mapLabelsRes, mapsRes, histRes] = await Promise.all([
      client.query(
        `SELECT id, owner_id, name, parent_id, creation_time, updated_time
         FROM public.folders ORDER BY id ASC`,
      ),
      client.query(
        `SELECT id, owner_id, title, color, parent_label_id, creation_time
         FROM public.labels ORDER BY id ASC`,
      ),
      client.query(
        `SELECT mindmap_id, label_id, owner_id
         FROM public.mindmap_labels ORDER BY mindmap_id ASC, label_id ASC`,
      ),
      client.query(
        `SELECT id, owner_id, title, description, folder_id, folder_path, xml, properties,
                starred, version, last_modification_by, creation_time, last_modification_time, last_open_time
         FROM public.mindmaps ORDER BY id ASC`,
      ),
      client.query(
        `SELECT id, mindmap_id, owner_id, xml, editor_name, creation_time
         FROM public.mindmap_history ORDER BY id ASC`,
      ),
    ]);

    await client.query('COMMIT');

    return {
      exportedAt: new Date().toISOString(),
      ownerEmail,
      folders: foldersRes.rows.map((r) => ({
        id: toInt(r.id),
        owner_id: String(r.owner_id),
        name: String(r.name),
        parent_id: r.parent_id !== null && r.parent_id !== undefined ? toInt(r.parent_id) : null,
        creation_time: toIso(r.creation_time),
        updated_time: toIso(r.updated_time),
      })),
      labels: labelsRes.rows.map((r) => ({
        id: toInt(r.id),
        owner_id: String(r.owner_id),
        title: String(r.title),
        color: String(r.color),
        parent_label_id:
          r.parent_label_id !== null && r.parent_label_id !== undefined
            ? toInt(r.parent_label_id)
            : null,
        creation_time: toIso(r.creation_time),
      })),
      mindmap_labels: mapLabelsRes.rows.map((r) => ({
        mindmap_id: toInt(r.mindmap_id),
        label_id: toInt(r.label_id),
        owner_id: String(r.owner_id),
      })),
      mindmaps: mapsRes.rows.map((r) => ({
        id: toInt(r.id),
        owner_id: String(r.owner_id),
        title: String(r.title),
        description: String(r.description ?? ''),
        folder_id: r.folder_id !== null && r.folder_id !== undefined ? toInt(r.folder_id) : null,
        folder_path: String(r.folder_path ?? ''),
        xml: String(r.xml),
        properties: String(r.properties ?? '{"zoom":0.8}'),
        starred: Boolean(r.starred),
        version: toInt(r.version),
        last_modification_by: String(r.last_modification_by ?? ''),
        creation_time: toIso(r.creation_time),
        last_modification_time: toIso(r.last_modification_time),
        last_open_time: toIso(r.last_open_time ?? r.last_modification_time),
      })),
      mindmap_history: histRes.rows.map((r) => ({
        id: toInt(r.id),
        mindmap_id: toInt(r.mindmap_id),
        owner_id: String(r.owner_id),
        xml: String(r.xml),
        editor_name: String(r.editor_name ?? ''),
        creation_time: toIso(r.creation_time),
      })),
    };
  } finally {
    client.release();
    await closeDbPool();
  }
}

async function importIntoFirestore(backup: BackupPayload): Promise<void> {
  const db = getFirebaseFirestore();
  const labelsByMap = new Map<number, number[]>();
  for (const ml of backup.mindmap_labels) {
    const list = labelsByMap.get(ml.mindmap_id) ?? [];
    list.push(ml.label_id);
    labelsByMap.set(ml.mindmap_id, list);
  }

  type WriteOp = { collection: string; id: string; data: Record<string, unknown> };
  const ops: WriteOp[] = [];

  for (const f of backup.folders) {
    ops.push({
      collection: FIRESTORE_COLLECTIONS.folders,
      id: String(f.id),
      data: {
        id: f.id,
        ownerId: f.owner_id,
        ownerEmail: backup.ownerEmail,
        name: f.name,
        parentId: f.parent_id,
        creationTime: f.creation_time,
        updatedTime: f.updated_time,
      },
    });
  }

  for (const l of backup.labels) {
    ops.push({
      collection: FIRESTORE_COLLECTIONS.labels,
      id: String(l.id),
      data: {
        id: l.id,
        ownerId: l.owner_id,
        ownerEmail: backup.ownerEmail,
        title: l.title,
        color: l.color,
        parentLabelId: l.parent_label_id,
        creationTime: l.creation_time,
      },
    });
  }

  for (const m of backup.mindmaps) {
    const labelIds = (labelsByMap.get(m.id) ?? []).sort((a, b) => a - b);
    ops.push({
      collection: FIRESTORE_COLLECTIONS.mindmaps,
      id: String(m.id),
      data: {
        id: m.id,
        ownerId: m.owner_id,
        ownerEmail: backup.ownerEmail,
        title: m.title,
        description: m.description,
        folderId: m.folder_id,
        folderPath: m.folder_path,
        xml: m.xml,
        properties: m.properties,
        starred: m.starred,
        version: m.version,
        lastModificationBy: m.last_modification_by,
        creationTime: m.creation_time,
        lastModificationTime: m.last_modification_time,
        lastOpenTime: m.last_open_time,
        labelIds,
      },
    });
    ops.push({
      collection: FIRESTORE_COLLECTIONS.mapSync,
      id: String(m.id),
      data: {
        mapId: m.id,
        ownerId: m.owner_id,
        ownerEmail: backup.ownerEmail,
        version: m.version,
        updatedAt: m.last_modification_time,
        clientId: null,
      },
    });
  }

  for (const h of backup.mindmap_history) {
    ops.push({
      collection: FIRESTORE_COLLECTIONS.mindmapHistory,
      id: String(h.id),
      data: {
        id: h.id,
        mindmapId: h.mindmap_id,
        ownerId: h.owner_id,
        ownerEmail: backup.ownerEmail,
        xml: h.xml,
        editorName: h.editor_name,
        creationTime: h.creation_time,
      },
    });
  }

  const maxId = (items: Array<{ id: number }>) =>
    items.reduce((max, item) => (item.id > max ? item.id : max), 0);

  ops.push(
    {
      collection: FIRESTORE_COLLECTIONS.counters,
      id: 'folders',
      data: { nextId: maxId(backup.folders) + 1 },
    },
    {
      collection: FIRESTORE_COLLECTIONS.counters,
      id: 'labels',
      data: { nextId: maxId(backup.labels) + 1 },
    },
    {
      collection: FIRESTORE_COLLECTIONS.counters,
      id: 'mindmaps',
      data: { nextId: maxId(backup.mindmaps) + 1 },
    },
    {
      collection: FIRESTORE_COLLECTIONS.counters,
      id: 'mindmap_history',
      data: { nextId: maxId(backup.mindmap_history) + 1 },
    },
  );

  // Batch writes (max 500 per Firestore batch; use 400 for safety)
  const BATCH_SIZE = 400;
  for (let i = 0; i < ops.length; i += BATCH_SIZE) {
    const chunk = ops.slice(i, i + BATCH_SIZE);
    const batch = db.batch();
    for (const op of chunk) {
      batch.set(db.collection(op.collection).doc(op.id), op.data, { merge: false });
    }
    await batch.commit();
  }

  // Verification pass: read back counts & XML bytes
  const [fsMaps, fsHist, fsFolders, fsLabels] = await Promise.all([
    db.collection(FIRESTORE_COLLECTIONS.mindmaps).where('ownerEmail', '==', backup.ownerEmail).get(),
    db
      .collection(FIRESTORE_COLLECTIONS.mindmapHistory)
      .where('ownerEmail', '==', backup.ownerEmail)
      .get(),
    db.collection(FIRESTORE_COLLECTIONS.folders).where('ownerEmail', '==', backup.ownerEmail).get(),
    db.collection(FIRESTORE_COLLECTIONS.labels).where('ownerEmail', '==', backup.ownerEmail).get(),
  ]);

  const expectedMapBytes = backup.mindmaps.reduce(
    (sum, m) => sum + Buffer.byteLength(m.xml, 'utf8'),
    0,
  );
  const actualMapBytes = fsMaps.docs.reduce(
    (sum, d) => sum + Buffer.byteLength(String(d.data()['xml'] ?? ''), 'utf8'),
    0,
  );

  console.log('[verify] Firestore counts:', {
    mindmaps: `${fsMaps.size}/${backup.mindmaps.length}`,
    mindmap_history: `${fsHist.size}/${backup.mindmap_history.length}`,
    folders: `${fsFolders.size}/${backup.folders.length}`,
    labels: `${fsLabels.size}/${backup.labels.length}`,
    mapXmlBytes: `${actualMapBytes}/${expectedMapBytes}`,
  });

  if (
    fsMaps.size !== backup.mindmaps.length ||
    fsHist.size !== backup.mindmap_history.length ||
    fsFolders.size !== backup.folders.length ||
    fsLabels.size !== backup.labels.length ||
    actualMapBytes !== expectedMapBytes
  ) {
    throw new Error('Verification mismatch between Supabase backup and Firestore!');
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const backupIn = getArgValue('--backup-in');
  const ownerEmail = getAllowedEmail();

  let backup: BackupPayload;
  if (backupIn) {
    const raw = fs.readFileSync(path.resolve(backupIn), 'utf8');
    backup = JSON.parse(raw) as BackupPayload;
    console.log(`[migrate] Loaded backup from ${backupIn}`);
  } else {
    console.log('[migrate] Exporting Supabase data in READ ONLY transaction...');
    backup = await exportFromSupabaseReadOnly(ownerEmail);
    const defaultDir = path.resolve(process.cwd(), 'scratch');
    fs.mkdirSync(defaultDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = getArgValue('--backup-out')
      ? path.resolve(getArgValue('--backup-out')!)
      : path.join(defaultDir, `supabase-backup-${stamp}.json`);
    fs.writeFileSync(outPath, JSON.stringify(backup, null, 2), 'utf8');
    console.log(`[migrate] Saved local backup snapshot to ${outPath}`);
  }

  const maxMapBytes = backup.mindmaps.reduce(
    (max, m) => Math.max(max, Buffer.byteLength(m.xml, 'utf8')),
    0,
  );
  console.log('[migrate] Summary:', {
    ownerEmail: backup.ownerEmail,
    mindmaps: backup.mindmaps.length,
    mindmap_history: backup.mindmap_history.length,
    folders: backup.folders.length,
    labels: backup.labels.length,
    mindmap_labels: backup.mindmap_labels.length,
    maxMapXmlBytes: maxMapBytes,
    dryRun,
  });

  if (maxMapBytes > 950_000) {
    throw new Error(
      `Mindmap XML exceeds Firestore safe single-document threshold (max=${maxMapBytes} bytes).`,
    );
  }

  if (dryRun) {
    console.log('[migrate] Dry-run complete. No writes made to Firestore or Supabase.');
    return;
  }

  console.log('[migrate] Writing records into Firestore...');
  await importIntoFirestore(backup);
  console.log('[migrate] Migration completed and verified successfully!');
}

main().catch((err) => {
  console.error('[migrate] FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
