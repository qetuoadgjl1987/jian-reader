import { fromBuffer, type Entry, type ZipFile } from 'yauzl';

export const ARCHIVE_LIMITS = { entries: 20000, total: 1024 ** 3, entry: 32 * 1024 ** 2, read: 128 * 1024 ** 2 };
export async function openArchive(bytes: Buffer, label: string, limits = ARCHIVE_LIMITS) {
  const zip = await new Promise<ZipFile>((resolve, reject) => fromBuffer(bytes, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (error, file) => error ? reject(new Error(`${label} 归档损坏或格式无效。`)) : resolve(file!)));
  const entries = new Map<string, Entry>(); let readBytes = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      let total = 0;
      zip.on('error', reject); zip.on('end', resolve);
      zip.on('entry', (entry: Entry) => {
        total += entry.uncompressedSize;
        if (entries.size >= limits.entries || total > limits.total || entries.has(entry.fileName) || entry.generalPurposeBitFlag & 1) { reject(new Error(`${label} 包含重复、加密或过大的内容，无法导入。`)); return; }
        entries.set(entry.fileName, entry); zip.readEntry();
      }); zip.readEntry();
    });
  } catch (error) { zip.close(); throw error; }
  const read = async (name: string) => {
    const entry = entries.get(name);
    if (!entry || entry.uncompressedSize > limits.entry) throw new Error(`${label} 的正文文件缺失或过大。`);
    const stream = await new Promise<import('node:stream').Readable>((resolve, reject) => zip.openReadStream(entry, (error, input) => error ? reject(error) : resolve(input!)));
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []; let size = 0;
      stream.on('error', reject);
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length; readBytes += chunk.length;
        if (size > limits.entry || readBytes > limits.read) { stream.destroy(new Error(`${label} 读取内容超限。`)); return; }
        chunks.push(chunk);
      }); stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
  };
  return { entries, read, close: () => zip.close() };
}
