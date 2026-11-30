import path from 'node:path';
import { fileId } from './identity';
import type { BatchProgress, OpenResult } from '../shared/types';

// One parse at a time bounds both memory and filesystem work. A generation
// check prevents a superseded import from replacing a later user selection.
export class ImportQueue {
  private generation = 0;
  private cancelled = false;
  private progress?: BatchProgress;
  constructor(private open: (filename: string, active: boolean) => Promise<OpenResult>, private invalidate: () => void, private report: (value: BatchProgress) => void) {}
  stop(superseded = false) {
    this.cancelled = true; if (superseded) this.generation++; this.invalidate();
    if (this.progress?.running) { this.progress = { ...this.progress, running: false }; this.report(this.progress); }
  }
  async run(paths: string[], onFirst?: (result: OpenResult) => Promise<void>): Promise<OpenResult> {
    if (!Array.isArray(paths) || paths.length > 100 || paths.some((value) => typeof value !== 'string' || !path.isAbsolute(value))) return { status: 'error', message: '每次最多导入 100 个本地文件。' };
    const generation = ++this.generation; this.cancelled = false;
    const items: BatchProgress['items'] = [], seen = new Set<string>(); let first: OpenResult | undefined;
    const report = (running: boolean) => { if (generation === this.generation) { this.progress = { items: [...items], total: paths.length, running }; this.report(this.progress); } };
    report(true);
    for (const filename of paths) {
      if (generation !== this.generation) return { status: 'stale' };
      if (this.cancelled) break;
      const key = fileId(filename), name = path.basename(filename);
      if (seen.has(key)) { items.push({ name, status: 'duplicate', message: '重复路径已跳过' }); report(true); continue; }
      seen.add(key);
      const result = await this.open(filename, !first);
      if (generation !== this.generation) return { status: 'stale' };
      if (result.status === 'opened') {
        const isFirst = !first; first ||= result;
        if (first.status === 'opened') first.library = result.library;
        items.push({ name, status: 'success' });
        if (isFirst) await onFirst?.(result);
      }
      else if (result.status === 'error') items.push({ name, status: 'error', message: result.message });
      report(true);
    }
    report(false);
    return first || (this.cancelled ? { status: 'cancelled' } : { status: 'error', message: `${items.find((item) => item.status === 'error')?.message || '没有成功导入的文件。'}${paths.length > 1 ? ' 请查看逐项结果。' : ''}` });
  }
}
