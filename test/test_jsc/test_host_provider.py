import json
import sys
import time

import pytest

from yt_dlp.extractor.youtube.jsc._builtin import host
from yt_dlp.extractor.youtube.jsc._builtin.host import HostJCP
from yt_dlp.extractor.youtube.jsc.provider import (
    JsChallengeProviderError,
    JsChallengeRequest,
    JsChallengeType,
    NChallengeInput,
)

emscripten_only = pytest.mark.skipif(sys.platform != 'emscripten', reason='requires the Pyodide host')


@pytest.fixture
def jcp(ie, logger):
    return HostJCP(ie, logger, None)


class TestHostJCP:
    @pytest.mark.skipif(sys.platform == 'emscripten', reason='native only')
    def test_unavailable_natively(self, jcp):
        assert not jcp.is_available()

    def test_unavailable_without_host(self, jcp, monkeypatch):
        monkeypatch.setattr(host, '_get_host', lambda: None)
        assert not jcp.is_available()

    @emscripten_only
    def test_available(self, jcp):
        assert jcp.is_available()

    @emscripten_only
    def test_run_js_stdout(self, jcp):
        assert jcp._run_js_runtime('console.log("a"); console.log(JSON.stringify({b: 1}))') == 'a\n{"b":1}\n'

    @emscripten_only
    def test_run_js_error(self, jcp):
        with pytest.raises(JsChallengeProviderError, match='boom'):
            jcp._run_js_runtime('throw new Error("boom")')

    def test_player_cache(self, jcp, monkeypatch, tmp_path):
        monkeypatch.setitem(jcp.ie._downloader.params, 'cachedir', str(tmp_path))
        monkeypatch.setattr(jcp, '_construct_stdin', lambda player, preprocessed, requests: (player, preprocessed))
        monkeypatch.setattr(jcp, '_get_player', lambda video_id, url: f'raw {url}')
        inputs = []

        def run(stdin):
            time.sleep(0.02)  # so that no two files have the same mtime
            inputs.append(stdin)
            player, preprocessed = stdin
            output = {'type': 'result', 'responses': [{'type': 'result', 'data': {}}]}
            return json.dumps(output if preprocessed else {**output, 'preprocessed_player': player.replace('raw', 'done')})

        monkeypatch.setattr(jcp, '_run_js_runtime', run)

        def solve(url):
            list(jcp._real_bulk_solve([JsChallengeRequest(JsChallengeType.N, NChallengeInput(url, ['x']), 'id')]))
            return inputs.pop()

        assert solve('p0') == ('raw p0', False)
        assert solve('p0') == ('done p0', True)
        for i in range(1, 6):
            assert solve(f'p{i}') == (f'raw p{i}', False)
        assert len(list(tmp_path.rglob('player,*'))) == jcp._MAX_CACHED_PLAYERS
        assert solve('p5') == ('done p5', True)
