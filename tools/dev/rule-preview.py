"""公式ルールのプレビューを起動する。引数は sphinx-autobuild と同じ。

sphinx-autobuild が画面に入れる読み直しの命令は、つなぎ先が --host と --port の値に固定される。
Docker では、その値がブラウザから見た場所と違うので、保存しても画面が読み直されない。
ここで、ページを開いた場所へつなぐ命令に替えてから起動する。
"""
import sys

from sphinx_autobuild import __main__, middleware

middleware.web_socket_script = lambda _: """
<script>
new WebSocket(`ws://${location.host}/websocket-reload`).onmessage = () => location.reload();
</script>
"""

if __name__ == "__main__":
    sys.exit(__main__.main())
