// Gives each instance an OPFS folder of its own. The page holds a web lock for as long as it needs
// the folder, so a folder without a lock was left by a closed page and can be deleted.
const ROOT = 'yt-dlp-wasm';
const lockName = (id) => `${ROOT}/${id}`;
// A terminated worker keeps its files open for a moment, and open files cannot be deleted
const DELETE_RETRIES_MS = [0, 100, 1000, 5000];

async function openRoot() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
}

async function removeFolder(root, id, unused = () => true) {
  for (const delay of DELETE_RETRIES_MS) {
    await new Promise((resolve) => { setTimeout(resolve, delay); });
    if (!unused()) return;
    if (await root.removeEntry(id, { recursive: true }).then(() => true, () => false)) return;
  }
}

// Deletes the files of closed pages. Rejects where OPFS is not available.
export async function removeLeftovers() {
  const root = await openRoot();
  for (const id of await Array.fromAsync(root.keys())) {
    await navigator.locks.request(lockName(id), { ifAvailable: true },
      (lock) => lock && removeFolder(root, id));
  }
}

// Runs in the worker
export const openFolder = async (id) => (await openRoot()).getDirectoryHandle(id);

// Rejects where OPFS is not available, such as in some private windows.
export async function createFolder() {
  const root = await openRoot();
  removeLeftovers().catch(() => {});
  const id = crypto.randomUUID();
  const unlock = await new Promise((resolve, reject) => {
    navigator.locks.request(lockName(id), () => new Promise((release) => { resolve(release); })).catch(reject);
  });
  const folder = await root.getDirectoryHandle(id, { create: true });
  const kept = new Set();
  let closed = false;

  async function removeWhenDone() {
    if (!closed) return;
    await removeFolder(root, id, () => !kept.size);
    // Also after a failed delete, because other pages only clean up folders without a lock
    if (!kept.size) unlock();
  }

  return {
    id,
    // Keeps a file until the returned function is called, even after `close`
    keep(name) {
      kept.add(name);
      let removal;
      return () => {
        removal ??= folder.removeEntry(name).then(() => {
          kept.delete(name);
          removeWhenDone();
        }, (error) => {
          // Lets the caller try again
          removal = undefined;
          throw error;
        });
        return removal;
      };
    },
    // Call after the worker is terminated
    close() {
      closed = true;
      removeWhenDone();
    },
  };
}
