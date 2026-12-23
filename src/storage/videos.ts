/** Recent-video history in IndexedDB (on-device only, max 5). */
export interface RecentVideo {
  id: string; name: string; duration: number; thumb: string; at: number; blob: Blob;
}
const DB = 'darts-form-check'; const STORE = 'videos'; export const MAX_RECENT = 5;

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
  });
}
export async function listRecent(): Promise<Omit<RecentVideo, 'blob'>[]> {
  try {
    const all = await tx<RecentVideo[]>('readonly', (s) => s.getAll() as IDBRequest<RecentVideo[]>);
    return all.sort((a, b) => b.at - a.at).map(({ blob: _b, ...rest }) => rest);
  } catch { return []; }
}
export async function getRecent(id: string): Promise<RecentVideo | null> {
  try { return (await tx<RecentVideo>('readonly', (s) => s.get(id) as IDBRequest<RecentVideo>)) ?? null; }
  catch { return null; }
}
export async function deleteRecent(id: string): Promise<void> {
  try { await tx('readwrite', (s) => s.delete(id)); } catch { /* ignore */ }
}
export async function saveRecent(v: RecentVideo): Promise<void> {
  try {
    await tx('readwrite', (s) => s.put(v));
  } catch {
    // Quota fallback: drop oldest and retry once; give up silently after.
    try {
      const all = await listRecent();
      for (const old of all.slice(2)) await deleteRecent(old.id);
      await tx('readwrite', (s) => s.put(v));
    } catch { return; }
  }
  const all = await listRecent();
  for (const old of all.slice(MAX_RECENT)) await deleteRecent(old.id);
}
