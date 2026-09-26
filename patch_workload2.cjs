const fs = require('fs');
let content = fs.readFileSync('server.ts', 'utf8');

const endTarget = `  } catch (err: any) {
    console.error('[Firebase Sync] Failed chunk-save workload records to Firestore:', err.message);
  } finally {
    isSyncingWorkload = false;
  }
}`;

const endReplacement = `    } // End of while loop
  } catch (err: any) {
    console.error('[Firebase Sync] Failed chunk-save workload records to Firestore:', err.message);
  } finally {
    isSyncingWorkload = false;
  }
}`;

content = content.replace(endTarget, endReplacement);
fs.writeFileSync('server.ts', content);
