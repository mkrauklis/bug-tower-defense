"""Local dev server for previewing this project -- identical to `python -m
http.server`, except every response gets `Cache-Control: no-store`.

Root cause this exists to fix: plain http.server sends a `Last-Modified`
header but no `Cache-Control`/`Expires`, so browsers apply RFC 7234
heuristic caching and can keep serving an old cached copy of a .js file
for a long time without even issuing a conditional request -- confirmed
directly this session (editor.js kept serving a version missing several
just-pushed features, in a FRESH tab, after repeated reloads and cache-
busting query strings on the PAGE url, which only busts the page itself,
not the script tags' own cached URLs). During active development the
file on disk can change from one second to the next, so "no caching at
all" is the only thing that's actually correct here.
"""

import http.server
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    http.server.test(HandlerClass=NoCacheHandler, port=port)
