// Installs yt-dlp's dependencies into a Pyodide instance. `locked` and `pypi` add packages on top.
import pins from './pins.json' with { type: 'json' };

// Pyodide's own lockfile pins these.
const LOCKED = ['micropip', 'pycryptodome', 'brotli', 'certifi'];

// pins.json comes from upstream's requirements. micropip evaluates the environment markers in it.
export async function installDependencies(py, { locked = [], pypi = [] } = {}) {
  await py.loadPackage([...LOCKED, ...locked], { messageCallback: () => {} });
  const micropip = py.pyimport('micropip');
  // PyPI sometimes fails a metadata request
  for (let attempt = 1; ; attempt++) {
    try {
      return await micropip.install([...pins.pypi, ...pypi]);
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}
