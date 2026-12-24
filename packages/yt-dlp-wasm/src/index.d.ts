export interface YtDlpOptions {
  /** URL of a CORS proxy for requests from a browser. */
  corsProxy?: string;
  /** Access key for the proxy. */
  corsProxyKey?: string;
  /**
   * The text of a Netscape cookies.txt file. `extractInfo` and `download` use it as `cookiefile`
   * unless their options set one. `run` adds `--cookies` unless the arguments have
   * `--cookies` or `--no-cookies`. It stays in memory and is never written to disk.
   * An empty string means no cookies.
   */
  cookies?: string;
  /**
   * Where Pyodide loads from. Defaults to jsDelivr in browsers and to the npm package in Node.js.
   * Another version of Pyodide makes the start slower, because the snapshot fits only the default one.
   * In Node.js, setting this at all does.
   */
  pyodideIndexURL?: string;
  /** Browser only. Where the ffmpeg.wasm core loads from. Defaults to jsDelivr. */
  ffmpegCoreURL?: string;
  /** Browser only. The snapshot to start from. Defaults to the package's dist/ folder next to this module. */
  snapshotURL?: string;
  /** Browser only. A yt-dlp wheel to install instead of starting from the snapshot, which is slower. */
  wheelURL?: string;
  /**
   * Node.js only. A directory that keeps yt-dlp's cache for later instances, which makes repeated
   * YouTube extractions faster. By default the cache is in memory. The command uses
   * `yt-dlp-wasm` in the user's cache directory.
   */
  cacheDir?: string;
  /**
   * Browser only. `'opfs'` keeps downloads on disk, in the browser's origin private file system,
   * instead of in memory. `download` then resolves with `StoredFile` objects. Where the browser
   * does not allow it, such as in some private windows, the same objects hold files in memory.
   */
  storage?: 'memory' | 'opfs';
  /** Environment variables for Python. */
  env?: Record<string, string>;
  /** Receives each line yt-dlp writes. */
  onLog?: (line: string, stream: 'stdout' | 'stderr') => void;
}

/** yt-dlp's options as plain JSON, as passed to Python's `YoutubeDL`. Callbacks are not supported. */
export type YtDlpJsonOptions = Record<string, unknown>;

export type YtDlpProgress =
  | {
      type: 'download';
      status: 'downloading' | 'finished' | 'error';
      downloadedBytes: number | null;
      totalBytes: number | null;
      /** Bytes per second. */
      speed: number | null;
      /** Seconds left. */
      eta: number | null;
      filename: string | null;
    }
  | {
      type: 'postprocessor';
      status: 'started' | 'processing' | 'finished';
      postprocessor: string;
      filename: string | null;
    };

export interface DownloadOptions {
  onProgress?: (event: YtDlpProgress) => void;
  /** Node.js only. Where files are written. Defaults to the current directory. */
  outputDir?: string;
}

/** A file produced in a browser. The bytes are removed from the in-memory filesystem. */
export interface BrowserFile {
  name: string;
  data: Uint8Array;
  mimeType: string;
}

/** A file produced in a browser with `storage: 'opfs'`. */
export interface StoredFile {
  name: string;
  /** Can be read after `close()` and `terminate()`, until `remove()` is called or the page closes. */
  file: File;
  mimeType: string;
  /** Deletes the file from the browser's storage. Call it after the user has saved the file. */
  remove(): Promise<void>;
}

/** A file written to `outputDir` in Node.js. */
export interface NodeFile {
  name: string;
  path: string;
  size: number;
  mimeType: string;
}

export interface YtDlp {
  /** Runs yt-dlp with command-line arguments and resolves with the exit code. */
  run(args: string[]): Promise<number>;
  /** Resolves with the info dict. */
  extractInfo(url: string, options?: YtDlpJsonOptions): Promise<Record<string, any>>;
  /** `url` may also be an info dict from `extractInfo`, which skips extracting the page again. */
  download(url: string | Record<string, unknown>, options?: YtDlpJsonOptions, download?: DownloadOptions): Promise<Array<BrowserFile | StoredFile | NodeFile>>;
  /** Finishes the calls in progress, then releases Pyodide. */
  close(): Promise<void>;
  /** Browser: stops now and calls in progress reject. Node.js: refuses new calls only. */
  terminate(): void;
}

export class YtDlpError extends Error {
  /** The Python exception class, such as `DownloadError`. */
  type?: string;
  traceback?: string;
}

/** Rejects if the runtime has no JSPI. */
export function createYtDlp(options?: YtDlpOptions): Promise<YtDlp>;

/**
 * Browser only. Deletes files that closed pages left with `storage: 'opfs'`, without starting yt-dlp.
 * A file that cannot be deleted is left for the next call. Rejects where the browser does not allow
 * this storage.
 */
export function removeLeftovers(): Promise<void>;
