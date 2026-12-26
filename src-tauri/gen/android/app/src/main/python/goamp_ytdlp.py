"""Runs yt-dlp inside the app, as the desktop build runs its executable.

`run(argv, zipapp)` takes the same arguments `commands/youtube.rs` passes on
the command line and returns `[exit_code, stdout, stderr]`. Several calls may
run at once (a search while the next autoplay track resolves), each on its own
thread, so `sys.stdout` and `sys.stderr` are replaced once by objects that
write to the calling thread's buffers.

`zipapp` is the path of a yt-dlp release zipapp that an update put in app
storage, or None for the copy bundled in the APK. When it changes, the loaded
`yt_dlp` modules are dropped so the next call imports the other copy.
"""

import io
import sys
import threading

_local = threading.local()
_switch = threading.Lock()
_active_zipapp = None


class _ThreadStream(io.TextIOBase):
    """Writes to the current thread's buffer, else to the original stream."""

    def __init__(self, name, fallback):
        self._name = name
        self._fallback = fallback

    def _target(self):
        return getattr(_local, self._name, None) or self._fallback

    def write(self, s):
        return self._target().write(s)

    def flush(self):
        self._target().flush()

    def isatty(self):
        return False

    @property
    def encoding(self):
        return "utf-8"


if not isinstance(sys.stdout, _ThreadStream):
    sys.stdout = _ThreadStream("out", sys.stdout)
    sys.stderr = _ThreadStream("err", sys.stderr)


def _use_zipapp(zipapp):
    """Put `zipapp` (or the bundled copy, for None) first on the import path."""
    global _active_zipapp
    if zipapp == _active_zipapp:
        return
    with _switch:
        if zipapp == _active_zipapp:
            return
        if _active_zipapp is not None and _active_zipapp in sys.path:
            sys.path.remove(_active_zipapp)
        if zipapp is not None:
            sys.path.insert(0, zipapp)
        for name in [m for m in sys.modules if m == "yt_dlp" or m.startswith("yt_dlp.")]:
            del sys.modules[name]
        _active_zipapp = zipapp


def version(zipapp=None):
    """The version of the yt-dlp that `run` would use with this `zipapp`."""
    _use_zipapp(zipapp)
    from yt_dlp.version import __version__

    return __version__


def run(argv, zipapp=None):
    _use_zipapp(zipapp)
    out, err = io.StringIO(), io.StringIO()
    _local.out, _local.err = out, err
    code = 0
    try:
        import yt_dlp

        yt_dlp.main([str(a) for a in argv])
    except SystemExit as e:
        if e.code is None:
            code = 0
        elif isinstance(e.code, int):
            code = e.code
        else:
            err.write(str(e.code) + "\n")
            code = 1
    except BaseException as e:  # noqa: BLE001 - report, never crash the app
        err.write("ERROR: %s: %s\n" % (type(e).__name__, e))
        code = 1
    finally:
        _local.out, _local.err = None, None
    return [code, out.getvalue(), err.getvalue()]
