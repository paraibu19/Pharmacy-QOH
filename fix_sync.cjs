const fs = require('fs');

let content = fs.readFileSync('server.ts', 'utf8');

const target = `async function syncWorkloadRecordsFromFirestore(): Promise<any[]> {
  if (!adminDb) {
    return [];
  }
  try {
    console.log(\`[Firebase Workload Sync] Fetching workload chunks with pagination to avoid 128MB query payload limits...\`);
    
    let hasMore = true;
    let lastDoc: any = null;
    const pageSize = 250; // Fetch up to 50 chunks at a time
    const allDocData: any[] = [];
    let iterations = 0;
    
    while (hasMore && iterations < 50) { // Limit to 5 iterations initially for stability
      iterations++;
      let q = adminDb.collection('workload_records')
        .orderBy('__name__') // Order by document ID to support stable pagination
        .limit(pageSize);
        
      if (lastDoc) {
        q = q.startAfter(lastDoc);
      }
      
      const fetchPromise = q.get();
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore fetch timeout')), 30000));
      const snapshot = await Promise.race([fetchPromise, timeoutPromise]) as any;
      
      if (snapshot.empty) {
        hasMore = false;
        break;
      }
      
      for (const doc of snapshot.docs) {
        if (doc.id.startsWith('chunk_')) {
          allDocData.push({ id: doc.id, data: doc.data() });
        }
      }
      
      lastDoc = snapshot.docs[snapshot.docs.length - 1];
      if (snapshot.docs.length < pageSize) {
        hasMore = false;
      }
    }`;

const replacement = `async function syncWorkloadRecordsFromFirestore(): Promise<any[]> {
  if (!adminDb) {
    return [];
  }
  try {
    console.log(\`[Firebase Workload Sync] Fetching workload chunks explicitly by ID to bypass 128MB query limits...\`);
    
    const allDocData: any[] = [];
    let hasMore = true;
    let currentChunkIdx = 0;
    const batchSize = 100;
    
    while (hasMore) {
      const promises: Promise<any>[] = [];
      for (let i = 0; i < batchSize; i++) {
        const chunkId = \`chunk_\${currentChunkIdx + i}\`;
        promises.push(adminDb.collection('workload_records').doc(chunkId).get());
      }
      
      const results = await Promise.all(promises);
      let foundInBatch = 0;
      
      for (const snapshot of results) {
        if (snapshot.exists) {
          allDocData.push({ id: snapshot.id, data: snapshot.data() });
          foundInBatch++;
        }
      }
      
      currentChunkIdx += batchSize;
      
      if (foundInBatch < batchSize) {
        // If we didn't find all chunks in the batch, it means we reached the end.
        hasMore = false;
      }
    }`;

content = content.replace(target, replacement);
fs.writeFileSync('server.ts', content);
