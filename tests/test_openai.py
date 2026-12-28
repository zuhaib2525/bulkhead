"""The adapter against a small server that speaks the protocol."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from bulkhead import Agent, Kernel, Tool, outside
from bulkhead.openai import Chat


def test_conversation_over_http():
    requests = []

    def answer(body):
        if "tools" not in body:
            return {"content": "42"}
        turn = sum(m["role"] == "assistant" for m in body["messages"])
        if turn < 2:
            name, arguments = [("page", {}), ("ask", {"question": "How many?", "handles": ["&1"]})][
                turn
            ]
            function = {"name": name, "arguments": json.dumps(arguments)}
            return {
                "content": None,
                "tool_calls": [{"id": f"c{turn}", "type": "function", "function": function}],
            }
        return {"content": "It says &2."}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append((self.path, self.headers["Authorization"], body))
            data = json.dumps({"choices": [{"message": answer(body)}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    chat = Chat("some-model", f"http://127.0.0.1:{server.server_port}/v1", key="k")
    kernel = Kernel([Tool("page", lambda: "There are 42.", outside("web"))], reader=chat.read)
    assert str(Agent(chat, kernel).run("How many are there?")) == "It says 42."
    server.shutdown()

    assert {path for path, _, _ in requests} == {"/v1/chat/completions"}
    assert {key for _, key, _ in requests} == {"Bearer k"}
    last = requests[-1][2]
    assert [m["role"] for m in last["messages"]] == [
        "system",
        "user",
        "assistant",
        "tool",
        "assistant",
        "tool",
    ]
    assert last["messages"][3] == {"role": "tool", "tool_call_id": "c0", "content": "&1"}
    # The model that can act never got to see the page.
    assert not any("There are 42" in json.dumps(body) for _, _, body in requests if "tools" in body)
