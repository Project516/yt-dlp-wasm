"""Stand-ins for subprocesses and threads on emscripten, which has neither.

Programs are Python callables registered by name:
    program(args, stdin: bytes, cwd, env) -> (stdout: bytes, stderr: bytes, returncode)
"""
import asyncio
import collections
import concurrent.futures
import errno
import functools
import io
import os
import subprocess

_PROGRAMS = {}


def register_program(name, program):
    _PROGRAMS[name] = program


def _host_ffmpeg(name):
    """Returns a program that runs ffmpeg or ffprobe on the host, or None if it can't"""
    try:
        import yt_dlp_host
        from pyodide.ffi import JsException, can_run_sync, run_sync, to_js
    except ImportError:
        return None
    if not hasattr(yt_dlp_host, 'run_ffmpeg') or not can_run_sync():
        return None

    def program(args, stdin, cwd, env):
        try:
            result = run_sync(yt_dlp_host.run_ffmpeg(name, to_js(args[1:]), cwd or os.getcwd(), to_js(stdin)))
        except JsException as e:
            # Like a binary that fails to start
            raise OSError(f'{name} could not be started on ffmpeg.wasm: {e.message}') from e
        return result.stdout.to_bytes(), result.stderr.to_bytes(), result.code
    return program


def find_program(name):
    name = os.fspath(name)
    basename = os.path.basename(name)
    program = _PROGRAMS.get(name) or _PROGRAMS.get(basename)
    if not program and basename in ('ffmpeg', 'ffprobe'):
        program = _host_ffmpeg(basename)
    return program


class HostPopen:
    """The subset of `subprocess.Popen` yt-dlp uses. The program runs to completion
    on `communicate`, `wait` or `poll`, so pipes can't be streamed."""

    def __init__(self, args, bufsize=-1, executable=None, stdin=None, stdout=None, stderr=None,
                 cwd=None, env=None, shell=False, text=None, encoding=None, errors=None,
                 universal_newlines=None, startupinfo=None, **kwargs):
        if isinstance(args, (str, bytes, os.PathLike)):
            args = [args]
        self.args = [os.fsdecode(a) for a in args]
        exe = os.fsdecode(executable or self.args[0])
        self._program = find_program(exe)
        if shell or not self._program:
            raise FileNotFoundError(errno.ENOENT, os.strerror(errno.ENOENT), exe)

        self._cwd, self._env = cwd, env
        self._targets = (stdout, stderr)
        self._text = bool(text or universal_newlines or encoding or errors)
        self._encoding, self._errors = encoding or 'utf-8', errors or 'strict'
        self.stdin = self.stdout = self.stderr = None
        self.pid = None
        self.returncode = None
        self._output = None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.wait()

    def _run(self, stdin=None):
        if self._output is None:
            if isinstance(stdin, str):
                stdin = stdin.encode(self._encoding, self._errors)
            out, err, self.returncode = self._program(self.args, stdin or b'', self._cwd, self._env)
            if self._targets[1] == subprocess.STDOUT:
                out, err = out + err, b''
            self._output = tuple(self._deliver(data, target) for data, target in zip((out, err), self._targets, strict=True))
        return self._output

    def _deliver(self, data, target):
        if target == subprocess.PIPE:
            return data.decode(self._encoding, self._errors) if self._text else data
        if isinstance(target, int) and target >= 0:
            os.write(target, data)
        elif target not in (None, subprocess.DEVNULL, subprocess.STDOUT):
            if isinstance(target, io.TextIOBase):
                target.write(data.decode(self._encoding, self._errors))
            else:
                target.write(data)
        return None

    def communicate(self, input=None, timeout=None):
        return self._run(input)

    def wait(self, timeout=None):
        self._run()
        return self.returncode

    def poll(self):
        return self.wait()

    def send_signal(self, sig):
        pass

    def terminate(self):
        pass

    def kill(self):
        pass


class _TaskFuture(concurrent.futures.Future):
    def _wait(self, timeout=None):
        from pyodide.ffi import run_sync

        if self.done():
            return
        waiter = asyncio.get_running_loop().create_future()
        self.add_done_callback(lambda _: waiter.done() or waiter.set_result(None))
        run_sync(asyncio.wait_for(waiter, timeout))

    def result(self, timeout=None):
        self._wait(timeout)
        return super().result(0)

    def exception(self, timeout=None):
        self._wait(timeout)
        return super().exception(0)


class TaskPoolExecutor(concurrent.futures.Executor):
    """The subset of `ThreadPoolExecutor` yt-dlp uses, on asyncio tasks. Another task
    runs only while one waits in `run_sync`, so this overlaps requests, not Python code."""

    def __init__(self, max_workers):
        self._max_workers = max_workers
        self._queue = collections.deque()
        self._futures = set()
        self._workers = set()
        self._shutdown = False

    def submit(self, fn, /, *args, **kwargs):
        if self._shutdown:
            raise RuntimeError('cannot schedule new futures after shutdown')
        future = _TaskFuture()
        self._futures.add(future)
        future.add_done_callback(self._futures.discard)
        self._queue.append((future, functools.partial(fn, *args, **kwargs)))
        if len(self._workers) < self._max_workers:
            self._workers.add(asyncio.ensure_future(self._work()))
        return future

    async def _work(self):
        while self._queue:
            future, fn = self._queue.popleft()
            if not future.set_running_or_notify_cancel():
                continue
            try:
                result = fn()
            except BaseException as e:
                future.set_exception(e)
            else:
                future.set_result(result)
        # Before the task ends, so `submit` never counts on a worker that has left the loop
        self._workers.discard(asyncio.current_task())

    def shutdown(self, wait=True, *, cancel_futures=False):
        self._shutdown = True
        if cancel_futures:
            for future in tuple(self._futures):
                future.cancel()
        if wait:
            for future in tuple(self._futures):
                future._wait()


def get_ident():
    """`threading.get_ident`, but different for each worker of a `TaskPoolExecutor`"""
    return id(asyncio.current_task())
