// An Emscripten filesystem that keeps file contents in the browser's origin private file system
// (OPFS), so large files stay out of memory. Names and directories are in memory, as in MEMFS.
// It has no yt-dlp code, so other Emscripten projects can use it. It runs in a dedicated worker.
//
// Emscripten creates files synchronously and OPFS does not, so a store keeps spare files open.
// A file created when no spare is left is a plain MEMFS file.
// Pyodide's own mountOPFS() covers only the files that exist when it mounts.
//
// OPFS allows one access handle per file. Modules in the same worker mount the same store, and
// `shareFile` puts a file from one module into another without a copy.

const SPARE_FILES = 8;
const EIO = 29;
const ENOSPC = 51;

// `folder` is an empty FileSystemDirectoryHandle that nothing else writes to.
export async function openStore(folder) {
  const spares = [];
  let nextName = 0;
  let filling;

  async function openFile() {
    const entry = await folder.getFileHandle(String(nextName++), { create: true });
    return { entry, handle: await entry.createSyncAccessHandle(), refs: 0 };
  }

  // Browsers limit open handles, and a full disk refuses new files. Files then go to memory.
  function fill() {
    filling ??= (async () => {
      while (spares.length < SPARE_FILES) spares.push(await openFile());
    })().catch(() => {}).finally(() => { filling = undefined; });
    return filling;
  }

  // Counts the nodes and open streams that use a file, because an unlinked file stays readable
  function release(file) {
    if (!file || --file.refs || file.kept) return;
    if (!file.saved && spares.length < SPARE_FILES) {
      file.handle.truncate(0);
      spares.push(file);
    } else {
      file.handle.close();
      folder.removeEntry(file.entry.name).catch(() => {});
    }
  }

  function mount(FS, path) {
    const MEMFS = FS.root.mount.type;

    // Anything but an ErrnoError would crash the module
    function io(action) {
      try {
        return action();
      } catch (error) {
        const full = error.name === 'QuotaExceededError';
        if (full) store.full = true;
        throw new FS.ErrnoError(full ? ENOSPC : EIO);
      }
    }

    const fileOps = {
      getattr(node) {
        const { saved, handle } = node.opfs;
        const size = saved ? saved.size : io(() => handle.getSize());
        const attr = MEMFS.node_ops.getattr(node);
        return { ...attr, size, blocks: Math.ceil(size / attr.blksize) };
      },
      setattr(node, { size, ...attr }) {
        MEMFS.node_ops.setattr(node, attr);
        if (size !== undefined) io(() => node.opfs.handle.truncate(size));
      },
    };

    const retain = ({ node }) => { node.opfs.refs++; };
    const streamOps = {
      open: retain,
      dup: retain,
      close: ({ node }) => io(() => release(node.opfs)),
      read: ({ node }, buffer, offset, length, position) => io(
        () => node.opfs.handle.read(buffer.subarray(offset, offset + length), { at: position })),
      write({ node }, buffer, offset, length, position) {
        node.mtime = node.ctime = Date.now();
        return io(() => node.opfs.handle.write(buffer.subarray(offset, offset + length), { at: position }));
      },
      llseek(stream, offset, whence) {
        if (whence !== 2) return MEMFS.stream_ops.llseek(stream, offset, whence);
        return MEMFS.stream_ops.llseek(stream, offset + io(() => stream.node.opfs.handle.getSize()), 0);
      },
    };

    function attach(node, file) {
      file.refs++;
      node.opfs = file;
      node.contents = null;
      node.node_ops = fileOps;
      node.stream_ops = streamOps;
    }

    function adopt(node) {
      if (FS.isDir(node.mode)) {
        node.node_ops = dirOps;
      } else if (FS.isFile(node.mode)) {
        const file = spares.pop();
        if (file) attach(node, file);
        fill();
      }
      return node;
    }

    const dirOps = {
      ...MEMFS.node_ops,
      mknod: (...args) => adopt(MEMFS.node_ops.mknod(...args)),
      unlink(parent, name) {
        const { opfs } = parent.contents[name];
        MEMFS.node_ops.unlink(parent, name);
        io(() => release(opfs));
      },
      rename(node, dir, name) {
        const replaced = dir.contents[name];
        MEMFS.node_ops.rename(node, dir, name);
        io(() => release(replaced?.opfs));
      },
    };

    FS.mkdirTree(path);
    FS.mount({
      mount: (options) => adopt(MEMFS.mount(options)),
      share(node, file) {
        release(node.opfs);
        attach(node, file);
      },
    }, {}, path);
  }

  // Resolves with a File on disk. The file can no longer be read through the filesystem, and
  // removing its node deletes it unless `kept` is set on it.
  async function save(file) {
    file.saved = { size: file.handle.getSize() };
    file.handle.flush();
    file.handle.close();
    return file.entry.getFile();
  }

  const store = { mount, fill, save, full: false };
  spares.push(await openFile());
  await fill();
  return store;
}

// Creates `path` with the contents of `file`, the `opfs` property of a node in another module.
// Both modules must have mounted the store at the same path.
export function shareFile(FS, path, file) {
  const node = FS.mknod(path, 0o100666, 0);
  node.mount.type.share(node, file);
}
