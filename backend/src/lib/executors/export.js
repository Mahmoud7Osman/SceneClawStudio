import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from '../storage.js';
import { getRun } from '../runs.js';
import { normalizeExport, extOf, exportFile } from '../exporter.js';
import { ensureDir, safeJoin } from '../fsx.js';

// Re-encodes a finished render into another format/size WITHOUT rendering again (ffmpeg only).
// params: { run: <render run id>, export: {...export settings} }. Uses the run's kept master when there is one (best quality),
// otherwise the run's final file (already compressed once: a second lossy encode, so the log says so).
export default async function exportExecutor({ projectId, meta, params, emit, signal }) {
  const src = getRun(projectId, params.run);
  // a render whose export step failed kept its master (listed in its files): it can be exported again
  const failedMaster = src?.kind === 'render' && src.status === 'failed' ? (src.files || []).find((f) => /\.master\.mp4$/.test(f)) : null;
  if (!src || !['render', 'export'].includes(src.kind) || (src.status !== 'done' && !failedMaster)) throw new Error('That render is not finished (or no longer exists).');
  const cwd = projectDir(projectId);
  const exists = (rel) => rel && fs.existsSync(safeJoin(cwd, rel));
  const master = src.master || failedMaster;
  const fromMaster = exists(master);
  const rel = fromMaster ? master : src.output;
  if (!exists(rel)) throw new Error('The rendered file is gone from the project folder (it was downloaded and removed). Render again.');
  const ex = normalizeExport(params.export);
  meta.scope = 'full'; meta.format = ex.format; meta.quality = ex.quality; meta.sourceRun = src.id;
  emit({ type: 'log', text: fromMaster ? `Source: the kept master of run ${src.id} (near-lossless).` : `Source: the final file of run ${src.id}. It was already compressed once, so this is a second lossy encode: for the best quality keep the master when rendering ("Keep a near-lossless master").` });
  ensureDir(path.join(cwd, 'outputs'));
  const finalRel = `outputs/render-${meta.id}.${extOf(ex.format)}`;
  emit({ type: 'phase', phase: 'exporting' });
  const srcBytes = fs.statSync(safeJoin(cwd, rel)).size;
  const res = await exportFile({ input: safeJoin(cwd, rel), output: path.join(cwd, finalRel), ex, emit, signal, onProgress: (v) => emit({ type: 'progress', value: v, label: `Encoding ${Math.round(v * 100)}%` }) });
  emit({ type: 'file', path: finalRel, action: 'Export' });
  emit({ type: 'log', text: `Final file: ${(res.bytes / 1048576).toFixed(1)} MB (source ${(srcBytes / 1048576).toFixed(1)} MB)` });
  return { output: finalRel, bytes: res.bytes, masterBytes: srcBytes };
}
