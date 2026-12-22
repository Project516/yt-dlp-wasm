"""Brings Python to the state that build-snapshot.mjs saves: yt-dlp imported and its caches filled.

A snapshot cannot hold compiled extension modules or JS objects, so nothing here may load one.
"""
import functools
import gc
import importlib
import importlib.machinery
import importlib.metadata
import json
import os
import sys
import types

NATIVE_PACKAGE = 'Crypto'


class DeferredModule(types.ModuleType):
    """Stands in for a module of the native package and imports the real one on first use"""
    preparing = True

    def __getattr__(self, name):
        if DeferredModule.preparing and name == 'new':
            # yt-dlp calls AES.new() without a mode at import, which pycryptodome refuses
            raise TypeError
        if DeferredModule.preparing or name.startswith('__'):
            raise AttributeError(name)
        module = importlib.import_module(self.__name__)
        self.__dict__.update(module.__dict__)
        return getattr(module, name)


class DeferredFinder:
    @staticmethod
    def find_spec(name, path=None, target=None):
        if name.partition('.')[0] == NATIVE_PACKAGE:
            return importlib.machinery.ModuleSpec(name, DeferredFinder, is_package=True)

    @staticmethod
    def create_module(spec):
        return DeferredModule(spec.name)

    @staticmethod
    def exec_module(module):
        if module.__name__ == NATIVE_PACKAGE:
            module.__version__ = importlib.metadata.version('pycryptodome')


sys.meta_path.insert(0, DeferredFinder)
# brotli is native too. Only the urllib handler uses it, and that never sends HTTP requests in wasm.
sys.modules['brotli'] = None

import yt_dlp
from yt_dlp.globals import all_plugins_loaded
from yt_dlp.postprocessor import ffmpeg

# yt-dlp asks ffmpeg for its version whenever it picks a format. Without the answer in its cache,
# that loads the whole ffmpeg.wasm core, even to read the info of a video.
with open('/tmp/ffmpeg-versions.json') as f:
    versions = json.load(f)
os.remove('/tmp/ffmpeg-versions.json')
get_output, ffmpeg._get_exe_version_output = ffmpeg._get_exe_version_output, lambda path, args: versions[path]
assert all(ffmpeg.FFmpegPostProcessor.get_versions().values())
ffmpeg._get_exe_version_output = get_output

os.environ['YTDLP_NO_PLUGINS'] = '1'
with yt_dlp.YoutubeDL({'quiet': True}) as ydl:
    # Compiles the URL patterns of all extractors
    for ie in ydl._ies.values():
        ie.suitable('https://example.com/')
    for name in ('Generic', 'Youtube'):
        ydl.get_info_extractor(name)
del os.environ['YTDLP_NO_PLUGINS'], ydl, ie
all_plugins_loaded.value = False

sys.meta_path.remove(DeferredFinder)
del sys.modules['brotli']
for name in [name for name in sys.modules if name.partition('.')[0] == NATIVE_PACKAGE]:
    assert isinstance(sys.modules.pop(name), DeferredModule), f'{name} was loaded'
DeferredModule.preparing = False
importlib.invalidate_caches()
gc.collect()
# These hold facts about the build machine, such as whether its output is a terminal
for cached in gc.get_objects():
    if isinstance(cached, functools._lru_cache_wrapper) and cached.__module__.startswith('yt_dlp.'):
        cached.cache_clear()
del cached
