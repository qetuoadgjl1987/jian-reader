// A private IndexedDB filesystem for shared StateStore. It grants no access to
// device paths. All external content must enter through the native picker.
export type StoredFile = string | Uint8Array;
let database: Promise<IDBDatabase> | undefined;
const open = () => database ||= new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('jian-reader-local', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('files');
  request.onerror = () => { database = undefined; reject(request.error); };
  request.onsuccess = () => resolve(request.result);
});
const error = (code: string) => Object.assign(new Error(code), { code });
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, set: (value: T) => void, fail: (reason: unknown) => void) => void): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode); let value: T;
    tx.oncomplete = () => resolve(value); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || error('EIO'));
    const fail = (reason: unknown) => { reject(reason); tx.abort(); };
    try { action(tx.objectStore('files'), (next) => { value = next; }, fail); } catch (reason) { fail(reason); }
  });
}
export async function readFile(filename: string, _encoding?: unknown): Promise<any> {
  return transaction('readonly', (store, set, fail) => { const request = store.get(filename); request.onsuccess = () => request.result === undefined ? fail(error('ENOENT')) : set(request.result); });
}
export async function writeFile(filename: string, data: StoredFile, options?: unknown) {
  return transaction<void>('readwrite', (store, _set, fail) => {
    const exclusive = !!options && typeof options === 'object' && (options as { flag?: string }).flag === 'wx';
    const request = store.getKey(filename); request.onsuccess = () => { if (exclusive && request.result !== undefined) fail(error('EEXIST')); else store.put(data, filename); };
  });
}
export async function rename(from: string, to: string) {
  return transaction<void>('readwrite', (store, _set, fail) => { const request = store.get(from); request.onsuccess = () => { if (request.result === undefined) fail(error('ENOENT')); else { store.put(request.result, to); store.delete(from); } }; });
}
export async function unlink(filename: string) { await transaction<void>('readwrite', (store) => { store.delete(filename); }); }
export async function mkdir(_directory: string, _options?: unknown) {}
export async function listFiles() { return transaction<IDBValidKey[]>('readonly', (store, set) => { const request = store.getAllKeys(); request.onsuccess = () => set(request.result); }); }
export const promises = { readFile, writeFile, rename, unlink, mkdir };
export default { promises };
