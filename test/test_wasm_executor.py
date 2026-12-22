#!/usr/bin/env python3

# Allow direct execution
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest

pytestmark = pytest.mark.skipif(sys.platform != 'emscripten', reason='regular Python has threads')


def sleep(ms):
    import js
    from pyodide.ffi import run_sync

    run_sync(js.Promise.new(lambda resolve, _: js.setTimeout(resolve, ms)))


@pytest.fixture
def pool():
    from yt_dlp.utils._wasm import TaskPoolExecutor

    with TaskPoolExecutor(3) as pool:
        yield pool


def test_map_overlaps_and_keeps_order(pool):
    from yt_dlp.utils._wasm import get_ident

    running, peak, idents = 0, 0, set()

    def job(i):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        ident = get_ident()
        idents.add(ident)
        sleep(40 - 10 * (i % 4))
        assert get_ident() == ident
        running -= 1
        return i

    assert list(pool.map(job, range(10))) == list(range(10))
    assert peak == 3
    assert len(idents) >= 3


def test_error_reaches_the_caller_and_the_pool_goes_on(pool):
    def fail():
        sleep(1)
        raise ValueError('expected')

    with pytest.raises(ValueError, match='expected'):
        pool.submit(fail).result()
    assert pool.submit(lambda: 'next').result() == 'next'


def test_timeout(pool):
    future = pool.submit(sleep, 100)
    with pytest.raises(TimeoutError):
        future.result(0.01)
    assert future.result() is None


def test_jobs_can_submit_jobs(pool):
    assert pool.submit(lambda: list(pool.map(lambda i: sleep(1) or i, range(4)))).result() == [0, 1, 2, 3]


def test_shutdown_waits_for_queued_jobs(pool):
    done = []
    for i in range(6):
        pool.submit(lambda i=i: sleep(5) or done.append(i))
    pool.shutdown()
    assert sorted(done) == list(range(6))
    with pytest.raises(RuntimeError):
        pool.submit(sleep, 1)


if __name__ == '__main__':
    pytest.main([__file__])
