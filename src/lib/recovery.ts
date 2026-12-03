import fs from "fs";
import path from "path";
import { getDb, initDb } from "./db";
import { processUploadedFile, setDocumentProgress } from "./ingestion";
import { enqueueJob } from "./jobQueue";
import { readyDir } from "./uploads";

/** Queue an uploaded file for processing, showing its place in line on the document. */
export function enqueueUploadProcessing(documentId: string, filePath: string, fileName: string, moduleId: string | null, title: string) {
  enqueueJob({
    id: documentId,
    run: () => processUploadedFile(documentId, filePath, fileName, moduleId, title),
    onPosition: (ahead) => {
      if (ahead > 0) void setDocumentProgress(documentId, `Queued — ${ahead} file${ahead === 1 ? "" : "s"} ahead`).catch(() => {});
    },
  });
}

const INTERRUPTED =
  "Processing was interrupted by a server restart and the file is no longer on the server. Upload it again (Drive imports: use Retry).";

/**
 * Run once at server start. The processing queue lives in memory, so a restart (crash or
 * redeploy) forgets it. Re-queue every upload whose file is still on disk; mark the rest as
 * failed instead of leaving them on "Queued" forever; delete files no document needs anymore.
 */
export async function resumeInterruptedProcessing() {
  await initDb();
  const db = getDb();
  const res = await db.execute(
    "SELECT id, title, file_name, module_id, upload_path FROM documents WHERE status = 'processing' ORDER BY created_at ASC"
  );

  let resumed = 0;
  let failed = 0;
  const keep = new Set<string>();
  for (const r of res.rows) {
    const id = String(r.id);
    const file = r.upload_path ? String(r.upload_path) : null;
    if (file && fs.existsSync(file)) {
      keep.add(path.resolve(file));
      await setDocumentProgress(id, "Queued — resuming after server restart").catch(() => {});
      enqueueUploadProcessing(id, file, String(r.file_name || r.title), r.module_id ? String(r.module_id) : null, String(r.title));
      resumed++;
    } else {
      await db.execute({
        sql: "UPDATE documents SET status = 'error', error = ?, progress = NULL, upload_path = NULL WHERE id = ?",
        args: [INTERRUPTED, id],
      });
      failed++;
    }
  }

  // Leftover files of deleted or finished documents.
  let removed = 0;
  for (const f of fs.readdirSync(readyDir())) {
    const p = path.resolve(path.join(readyDir(), f));
    if (!keep.has(p)) {
      fs.rmSync(p, { force: true });
      removed++;
    }
  }

  if (resumed || failed || removed) {
    console.log(`[recovery] resumed ${resumed} upload(s), marked ${failed} interrupted, removed ${removed} leftover file(s)`);
  }
}
