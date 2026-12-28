"""A model behind any server that speaks the chat completions protocol of OpenAI."""

from __future__ import annotations

import json
import os
import urllib.request
from typing import Any

from .agent import Call, Reply


class Chat:
    """Serves as the model of an agent and, through ``read``, as the reader of a kernel."""

    def __init__(self, model: str, url: str = "https://api.openai.com/v1", key: str | None = None):
        self.model = model
        self.url = url.rstrip("/")
        self.key = key or os.environ.get("OPENAI_API_KEY", "")

    def __call__(self, messages: list[dict], tools: list[dict]) -> Reply:
        message = self._post(
            messages=[wire(message) for message in messages],
            tools=[{"type": "function", "function": tool} for tool in tools],
        )
        calls = []
        for call in message.get("tool_calls") or []:
            function = call["function"]
            try:
                arguments = json.loads(function["arguments"] or "{}")
            except ValueError:
                arguments = {}
            calls.append(Call(call["id"], function["name"], arguments))
        return Reply(message.get("content") or "", calls)

    def read(self, question: str, data: list[Any]) -> str:
        """Answer from the data. This conversation has no tools and is thrown away."""
        text = "\n\n".join(json.dumps(item, ensure_ascii=False) for item in data)
        message = self._post(
            messages=[
                {"role": "system", "content": "Answer from the data. Give only the answer."},
                {"role": "user", "content": f"{question}\n\nData:\n{text}"},
            ]
        )
        return message.get("content") or ""

    def _post(self, **body: Any) -> dict:
        request = urllib.request.Request(
            f"{self.url}/chat/completions",
            json.dumps({"model": self.model, **body}).encode(),
            {"Content-Type": "application/json", "Authorization": f"Bearer {self.key}"},
        )
        with urllib.request.urlopen(request, timeout=300) as response:
            return json.load(response)["choices"][0]["message"]


def wire(message: dict) -> dict:
    if message["role"] == "tool":
        return {"role": "tool", "tool_call_id": message["id"], "content": message["content"]}
    if not message.get("calls"):
        return {"role": message["role"], "content": message["content"]}
    calls = [
        {
            "id": call.id,
            "type": "function",
            "function": {"name": call.name, "arguments": json.dumps(dict(call.arguments))},
        }
        for call in message["calls"]
    ]
    return {"role": "assistant", "content": message["content"], "tool_calls": calls}
