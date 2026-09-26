const fs = require('fs');

let content = fs.readFileSync('server.ts', 'utf8');

const target = `let isSyncingWorkload = false;

async function saveWorkloadRecordsBulkToFirestoreNdjson(): Promise<void> {
  if (!adminDb) return;
  if (isSyncingWorkload) {
    console.log('[Firebase Sync] Workload sync already in progress, skipping concurrent duplicate request.');
    return;
  }
  isSyncingWorkload = true;`;

const replacement = `let isSyncingWorkload = false;
let workloadSyncRequested = false;

async function saveWorkloadRecordsBulkToFirestoreNdjson(): Promise<void> {
  if (!adminDb) return;
  workloadSyncRequested = true;
  if (isSyncingWorkload) {
    console.log('[Firebase Sync] Workload sync already in progress, queued for next pass.');
    return;
  }
  isSyncingWorkload = true;

  try {
    while (workloadSyncRequested) {
      workloadSyncRequested = false;`;

content = content.replace(target, replacement);

const target2 = `    if (currentChunk.length > 0) {
      const chunkDocId = \`chunk_\${chunkIdx}\`;
      const docRef = adminDb.collection('workload_records').doc(chunkDocId);
      const chunkData = {
        chunkId: chunkIdx,
        updatedAt: new Date().toISOString(),
        records: cleanServerUndefined(currentChunk)
      };
      await docRef.set(chunkData, { merge: false });
      chunkIdx++;
    }
    
    const lastWrittenIdx = chunkIdx - 1;`;

const replacement2 = `    if (currentChunk.length > 0) {
      const chunkDocId = \`chunk_\${chunkIdx}\`;
      const docRef = adminDb.collection('workload_records').doc(chunkDocId);
      const chunkData = {
        chunkId: chunkIdx,
        updatedAt: new Date().toISOString(),
        records: cleanServerUndefined(currentChunk)
      };
      await docRef.set(chunkData, { merge: false });
      chunkIdx++;
    }
    
    const lastWrittenIdx = chunkIdx - 1;`;

const endTarget = `  } catch (err: any) {
    console.error('[Firebase Sync Error]', err.message);
  } finally {
    isSyncingWorkload = false;
  }
}`;

const endReplacement = `    } // End of while loop
  } catch (err: any) {
    console.error('[Firebase Sync Error]', err.message);
  } finally {
    isSyncingWorkload = false;
  }
}`;

content = content.replace(endTarget, endReplacement);
fs.writeFileSync('server.ts', content);
