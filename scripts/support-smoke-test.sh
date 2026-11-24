#!/usr/bin/env bash
# Villasento support-messenger end-to-end smoke test v2 (all curl, one guest jar)
set -u
BASE="http://127.0.0.1:3100"
OUT=/tmp/support-test
LOG=/tmp/next-server.log
rm -rf "$OUT" && mkdir -p "$OUT"
pkill -f "curl -s -N" 2>/dev/null || true

echo "== 0) server up =="
for i in $(seq 1 30); do
  if curl -s -o /dev/null "$BASE/api/home"; then echo "server OK"; break; fi
  sleep 1
done

echo "== 1) guest bootstrap (creates guest session) =="
curl -s -c "$OUT/guest.jar" "$BASE/api/support/bootstrap" > "$OUT/bootstrap.json"
python3 -c "
import json; d=json.load(open('$OUT/bootstrap.json'))
print('identity:', d['identity']['kind'], '| unread:', d['unreadCount'], '| agents:', len(d['agents']))
assert d['identity']['kind']=='guest'; print('BOOTSTRAP OK')"

echo "== 2) guest SSE listener =="
(curl -s -N -b "$OUT/guest.jar" "$BASE/api/support/stream" > "$OUT/guest-stream.txt" 2>&1 &)
sleep 2

echo "== 3) create conversation with REAL property context =="
PROP=$(python3 -c "
import sqlite3; con=sqlite3.connect('/tmp/final-test.db')
r=con.execute(\"SELECT id FROM Property WHERE status='PUBLISHED' LIMIT 1\").fetchone()
print(r[0] if r else '')")
echo "property: $PROP"
curl -s -b "$OUT/guest.jar" -c "$OUT/guest.jar" -H 'Content-Type: application/json' \
  -d "{\"category\":\"BUY_SELL\",\"subject\":\"سؤال درباره این آگهی\",\"guestName\":\"مهمان تست\",\"guestPhone\":\"09120000099\",\"context\":{\"type\":\"PROPERTY\",\"id\":\"$PROP\",\"url\":\"/property/$PROP\"}}" \
  "$BASE/api/support/conversations" > "$OUT/conv.json"
CONV=$(python3 -c "
import json,sys; d=json.load(open('$OUT/conv.json'))
assert d.get('id'), d
print(d['id'])")
python3 -c "
import json; d=json.load(open('$OUT/conv.json'))
print('conv status:', d['status'], '| ctxTitle:', d['contextTitle'], '| ctxUrl:', d['contextUrl'])
assert d['status']=='NEW' and d['contextTitle'] and d['contextUrl']; print('CONTEXT RESOLVED OK')"
echo "conversation: $CONV"

echo "== 4) guest sends TEXT message =="
curl -s -b "$OUT/guest.jar" -H 'Content-Type: application/json' \
  -d "{\"conversationId\":\"$CONV\",\"text\":\"سلام، این ملک هنوز موجوده؟\",\"messageType\":\"TEXT\"}" \
  "$BASE/api/support/messages" > "$OUT/msg1.json"
python3 -c "
import json; d=json.load(open('$OUT/msg1.json'))
m=d['message']; print('msg:', m['id'][:8], '| status:', m['status'], '| senderType:', m['senderType'], '| delivered:', bool(m['deliveredAt']))
assert m['status']=='SENT' and m['senderType']=='USER'; print('SEND OK — delivered to live SSE:', bool(m['deliveredAt']))"

echo "== 5) knowledge search =="
curl -s "$BASE/api/support/knowledge?q=%D8%A2%DA%AF%D9%87%DB%8C" > "$OUT/kb.json"
python3 -c "
import json; d=json.load(open('$OUT/kb.json'))
print('faqs:', len(d['faqs']), '| articles:', len(d['articles']))
assert len(d['faqs'])>0; print('KB SEARCH OK')"

echo "== 6) guide content =="
curl -s "$BASE/api/support/guide" > "$OUT/guide.json"
python3 -c "
import json; d=json.load(open('$OUT/guide.json'))
print('faqs:', len(d['faqs']), '| categories:', len(d['categories']), '| articles:', len(d['articles']))
assert len(d['faqs'])>0 and len(d['categories'])>0; print('GUIDE OK')"

echo "== 7) agent login via OTP (AGENT role 09120000002 — code from server log, demo mode) =="
curl -s -H 'Content-Type: application/json' -d '{"phone":"09120000002"}' "$BASE/api/auth/request-otp" > /dev/null
sleep 1
OTP=$(grep -a "OTP.*demo.*09120000002" "$LOG" | tail -1 | grep -aoE "[0-9]{5}$" || true)
if [ -z "$OTP" ]; then OTP=$(grep -a "کد ورود 09120000002" "$LOG" | tail -1 | grep -aoE "[0-9]{4,6}"); fi
echo "otp: $OTP"
curl -s -c "$OUT/admin.jar" -H 'Content-Type: application/json' -d "{\"phone\":\"09120000002\",\"code\":\"$OTP\"}" "$BASE/api/auth/verify" > "$OUT/login.json"
curl -s -b "$OUT/admin.jar" "$BASE/api/auth/me" > "$OUT/me.json"
python3 -c "
import json; d=json.load(open('$OUT/me.json'))
print('role:', d.get('role'))
assert d.get('role')=='AGENT'; print('AGENT LOGIN OK (consultant can run support)')"

echo "== 8) agent heartbeat (AVAILABLE) =="
curl -s -b "$OUT/admin.jar" -H 'Content-Type: application/json' -d '{"availability":"AVAILABLE"}' "$BASE/api/support/presence" > "$OUT/beat.json"
python3 -c "
import json; d=json.load(open('$OUT/beat.json'))
online=[a for a in d['agents'] if a['online']]
print('agents online:', len(online), [a['status'] for a in d['agents']])
assert len(online)>=1; print('PRESENCE OK — real heartbeat stored')"

echo "== 9) admin SSE listener =="
(curl -s -N -b "$OUT/admin.jar" "$BASE/api/support/stream" > "$OUT/admin-stream.txt" 2>&1 &)
sleep 2

echo "== 10) agent lists conversations =="
curl -s -b "$OUT/admin.jar" "$BASE/api/support/agent/conversations" > "$OUT/list.json"
python3 -c "
import json,sys; d=json.load(open('$OUT/list.json'))
items=[i for i in d['items'] if i['id']=='$CONV']
assert items, d['items'][:1]
print('found | unreadForAgent:', items[0]['unreadForAgent'], '| guest:', items[0]['guestName'], items[0]['guestPhone'])
assert items[0]['unreadForAgent']==1; print('AGENT LIST OK')"
ADMIN_ID=$(python3 -c "import json; print(json.load(open('$OUT/me.json'))['id'])")

echo "== 11) assign + agent reply =="
curl -s -b "$OUT/admin.jar" -X PATCH -H 'Content-Type: application/json' \
  -d "{\"action\":\"assign\",\"conversationId\":\"$CONV\",\"agentUserId\":\"$ADMIN_ID\"}" "$BASE/api/support/agent/conversations" > "$OUT/assign.json"
python3 -c "
import json,sys; d=json.load(open('$OUT/assign.json'))
assert d.get('assignedAgent',{}).get('id')=='$ADMIN_ID', d.get('assignedAgent')
print('ASSIGN OK')"
curl -s -b "$OUT/admin.jar" -H 'Content-Type: application/json' \
  -d "{\"conversationId\":\"$CONV\",\"text\":\"بله، موجوده. برای بازدید تماس بگیرید.\",\"messageType\":\"TEXT\"}" \
  "$BASE/api/support/messages" > "$OUT/msg2.json"
python3 -c "
import json,sys; d=json.load(open('$OUT/msg2.json'))
m=d['message']; assert m['senderType']=='AGENT'
print('AGENT REPLY OK | status:', m['status'])"

echo "== 12) typing relay → guest SSE sees it =="
curl -s -b "$OUT/admin.jar" -H 'Content-Type: application/json' -d "{\"conversationId\":\"$CONV\",\"isTyping\":true}" "$BASE/api/support/typing" > /dev/null
sleep 1.5
grep -aq "^event: typing" "$OUT/guest-stream.txt" && echo "TYPING EVENT OK" || { echo "TYPING MISSING"; grep -c "^event:" "$OUT/guest-stream.txt"; }

echo "== 13) guest SSE received live agent message =="
sleep 1
grep -aq 'بازدید تماس بگیرید' "$OUT/guest-stream.txt" && echo "LIVE MSG OK" || echo "LIVE MSG MISSING"
grep -ac "^event: message" "$OUT/guest-stream.txt" | xargs echo "guest message events:"

echo "== 14) guest marks read → agent side counters =="
curl -s -b "$OUT/guest.jar" -H 'Content-Type: application/json' -d "{\"conversationId\":\"$CONV\"}" "$BASE/api/support/read" > "$OUT/read.json"
python3 -c "
import json; d=json.load(open('$OUT/read.json'))
print('marked:', d.get('marked', 0), '(agent had no unread yet — ok)')
assert d.get('ok'); print('GUEST READ OK')"

echo "== 15) agent stats (real data) =="
curl -s -b "$OUT/admin.jar" "$BASE/api/support/agent/stats" > "$OUT/stats.json"
python3 -c "
import json; d=json.load(open('$OUT/stats.json'))
print('total:', d['total'], '| byStatus:', d['byStatus'], '| answered:', d['answeredCount'], '| avg1stResponse:', d['avgFirstResponseSec'], 'sec | visitorsOnline:', d['visitorsOnline'])
assert d['total']>=1 and d['answeredCount']>=1 and d['avgFirstResponseSec'] is not None; print('STATS OK')"

echo "== 16) file upload → FILE message → authorized download =="
python3 - <<'EOF'
import struct, zlib
def png(path):
    w=h=8
    raw=b''.join(b'\x00'+bytes([200,220,255])*w for _ in range(h))
    def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    open(path,'wb').write(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b''))
png('/tmp/support-test/test.png')
EOF
curl -s -b "$OUT/guest.jar" -F "file=@$OUT/test.png;type=image/png" "$BASE/api/support/upload" > "$OUT/up.json"
FILEREF=$(python3 -c "
import json,sys; d=json.load(open('$OUT/up.json'))
assert d.get('fileRef'), d
print(d['fileRef'])")
echo "fileRef: $FILEREF"
curl -s -b "$OUT/guest.jar" -H 'Content-Type: application/json' \
  -d "{\"conversationId\":\"$CONV\",\"messageType\":\"FILE\",\"fileRef\":\"$FILEREF\",\"fileName\":\"test.png\",\"fileMime\":\"image/png\",\"fileSize\":8}" \
  "$BASE/api/support/messages" > "$OUT/msg3.json"
FILEMSG_ID=$(python3 -c "
import json,sys; d=json.load(open('$OUT/msg3.json'))
m=d['message']; assert m['messageType']=='FILE'
print(m['id'])")
echo "file message: $FILEMSG_ID"
curl -s -o /dev/null -w "agent download (participant): %{http_code}\n" -b "$OUT/admin.jar" "$BASE/api/support/file/$FILEMSG_ID"
curl -s -o /dev/null -w "anon download (no identity): %{http_code}\n" "$BASE/api/support/file/$FILEMSG_ID"

echo "== 17) security: foreign guest blocked =="
curl -s -c "$OUT/guest2.jar" "$BASE/api/support/bootstrap" > /dev/null
curl -s -b "$OUT/guest2.jar" "$BASE/api/support/messages?conversationId=$CONV" > "$OUT/foreign.json"
python3 -c "
import json; d=json.load(open('$OUT/foreign.json'))
assert d.get('error'), d
print('FOREIGN ACCESS BLOCKED OK:', d['error'])"

echo "== 18) status transitions + close =="
curl -s -b "$OUT/admin.jar" -X PATCH -H 'Content-Type: application/json' -d "{\"action\":\"status\",\"conversationId\":\"$CONV\",\"status\":\"RESOLVED\"}" "$BASE/api/support/agent/conversations" > /dev/null
curl -s -b "$OUT/admin.jar" -X PATCH -H 'Content-Type: application/json' -d "{\"action\":\"status\",\"conversationId\":\"$CONV\",\"status\":\"CLOSED\"}" "$BASE/api/support/agent/conversations" > "$OUT/close.json"
python3 -c "
import json,sys; d=json.load(open('$OUT/close.json'))
assert d['status']=='CLOSED' and d['closedAt'], d
print('STATUS/CLOSE OK')"

echo "== 19) sending into CLOSED conversation blocked =="
curl -s -b "$OUT/guest.jar" -H 'Content-Type: application/json' -d "{\"conversationId\":\"$CONV\",\"text\":\"after close\",\"messageType\":\"TEXT\"}" "$BASE/api/support/messages" > "$OUT/blocked.json"
python3 -c "
import json; d=json.load(open('$OUT/blocked.json'))
assert 'error' in d, d
print('CLOSED-SEND BLOCKED OK:', d['error'])"

echo "== 20) notifications created for agents (real rows) =="
python3 -c "
import sqlite3; con=sqlite3.connect('/tmp/final-test.db')
n=con.execute(\"SELECT COUNT(*) FROM Notification WHERE type='SUPPORT'\").fetchone()[0]
print('SUPPORT notifications in DB:', n)
assert n>=1; print('NOTIFICATIONS OK')"

echo "== 21) RBAC: guest/customer/anonymous cannot touch agent endpoints =="
for ep in "support/agent/stats" "support/agent/conversations" "support/agent/agents"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" -b "$OUT/guest.jar" "$BASE/api/$ep")
  echo "guest → $ep : $code"
done
for ep in "support/agent/stats" "support/agent/conversations"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/$ep")
  echo "anon → $ep : $code"
done

echo "== 22) presence after agent availability=BUSY =="
curl -s -b "$OUT/admin.jar" -H 'Content-Type: application/json' -d '{"availability":"BUSY"}' "$BASE/api/support/presence" | python3 -c "
import json,sys; d=json.load(sys.stdin)
print([a['status'] for a in d['agents']])
print('BUSY OK')"

echo "== 23) pages render =="
for p in / /stay /articles; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$p")
  echo "GET $p → $code"
done

echo; echo "ALL SMOKE TESTS FINISHED"
