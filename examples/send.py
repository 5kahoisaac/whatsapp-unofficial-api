#!/usr/bin/env python3
"""Send a message through the gateway. Standard library only.

    API_KEY=... python3 examples/send.py 5511999999999@c.us "hello"
"""
import json
import os
import sys
import urllib.request

BASE = os.environ.get("BASE", "http://localhost:3000")
API_KEY = os.environ.get("API_KEY")


def send(chat_id: str, text: str) -> dict:
    payload = json.dumps({"chatId": chat_id, "content": text}).encode()
    request = urllib.request.Request(
        f"{BASE}/messages/send",
        data=payload,
        headers={"content-type": "application/json", "x-api-key": API_KEY},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


if __name__ == "__main__":
    if not API_KEY:
        sys.exit("set API_KEY")
    if len(sys.argv) != 3:
        sys.exit(f"usage: {sys.argv[0]} <chatId> <text>")

    print(json.dumps(send(sys.argv[1], sys.argv[2]), indent=2))
