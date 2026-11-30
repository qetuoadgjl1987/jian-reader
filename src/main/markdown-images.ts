import { promises as fs } from 'node:fs';
import path from 'node:path';
import { imageData } from '../core/image';

export function markdownImageLoader(filename: string) {
  const root = fs.realpath(path.dirname(filename)), cache = new Map<string, Promise<string>>(); let total = 0;
  return async (href: string): Promise<string> => {
    if (typeof href !== 'string' || href.length > 4096) throw new Error('图片路径无效。');
    let decoded: string; try { decoded = decodeURIComponent(href); } catch { throw new Error('图片路径编码无效。'); }
    if (!decoded || /[\\\0?#]/.test(decoded) || path.isAbsolute(decoded) || /^[a-z][a-z\d+.-]*:/i.test(decoded)) throw new Error('只允许相对路径的本地位图。');
    const directory = await root, real = await fs.realpath(path.resolve(directory, decoded)), relative = path.relative(directory, real);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('图片真实路径超出文档目录。');
    if (!cache.has(real)) cache.set(real, (async () => {
      const stat = await fs.stat(real);
      if (!stat.isFile() || stat.size > 16 * 1024 ** 2 || total + stat.size > 64 * 1024 ** 2) throw new Error('Markdown 图片超过读取限额。');
      total += stat.size;
      const data = await fs.readFile(real), after = await fs.stat(real);
      // Recheck the symlink after reading; never display a swapped resource.
      if (await fs.realpath(path.resolve(directory, decoded)) !== real || stat.size !== after.size || stat.mtimeMs !== after.mtimeMs) throw new Error('读取时图片发生变化。');
      return imageData(data);
    })());
    return cache.get(real)!;
  };
}
