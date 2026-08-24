#!/usr/bin/env bash
# Example calls against a running gateway.
#   API_KEY=... ./examples/curl.sh
set -euo pipefail

BASE="${BASE:-http://localhost:3000}"
KEY="${API_KEY:?set API_KEY}"
CHAT="${CHAT:-5511999999999@c.us}"
AUTH=(-H "x-api-key: ${KEY}")

echo "== health (no auth needed) =="
curl -s "${BASE}/health" | jq .

echo "== pending QR, if any =="
curl -s "${AUTH[@]}" "${BASE}/session/qr" | jq . || true
# Save it as a scannable image instead:
#   curl -s "${AUTH[@]}" "${BASE}/session/qr?format=png" -o qr.png

echo "== send a text message =="
curl -s -X POST "${BASE}/messages/send" "${AUTH[@]}" \
  -H 'content-type: application/json' \
  -d "{\"chatId\":\"${CHAT}\",\"content\":\"hello from the gateway\"}" | jq .

echo "== send an image by URL, with a caption =="
curl -s -X POST "${BASE}/messages/send" "${AUTH[@]}" \
  -H 'content-type: application/json' \
  -d "{
        \"chatId\": \"${CHAT}\",
        \"content\": {
          \"type\": \"image\",
          \"url\": \"https://upload.wikimedia.org/wikipedia/commons/thumb/8/89/Portal-puzzle.svg/240px-Portal-puzzle.svg.png\",
          \"caption\": \"an image\"
        }
      }" | jq .

echo "== list chats =="
curl -s "${AUTH[@]}" "${BASE}/chats?limit=5" | jq '.data[] | {id, name, unreadCount}'

echo "== recent messages in one chat =="
curl -s "${AUTH[@]}" "${BASE}/chats/${CHAT}/messages?limit=5" | jq '.data[] | {id, type, body, timestamp}'

echo "== mark as read =="
curl -s -X POST "${AUTH[@]}" "${BASE}/chats/${CHAT}/seen" | jq .
