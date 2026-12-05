#!/usr/bin/env bash
# ============================================================
# 存量数据迁移：role='pharmacy' → role='terminal'
#
# 背景：药店角色已改名为「终端(Terminal)」，ROLES.PHARMACY → ROLES.TERMINAL。
# 线上若已有 role='pharmacy' 的 staff_account 记录，登录后会被
# requireStaff 拒绝（token 里存旧 role，resolveActor 校验不过）。
#
# 用法：bash scripts/migrate-pharmacy-to-terminal.sh
# ============================================================
set -uo pipefail

echo "=== 扫描 role='pharmacy' 的 staff_account ==="
count_cmd="$(python3 - <<'PY'
import json
inner = json.dumps({"count": "staff_account", "query": {"role": "pharmacy"}}, ensure_ascii=False)
print(json.dumps([{"TableName": "staff_account", "CommandType": "COMMAND", "Command": inner}], ensure_ascii=False))
PY
)"
tcb db nosql execute --command "$count_cmd" --json 2>&1 | python3 -c "
import json,sys
d=json.load(sys.stdin)
for r in d.get('data',{}).get('results',[]):
    for x in (r if isinstance(r,list) else [r]):
        n=x.get('n')
        if isinstance(n,dict): n=n.get('\$numberInt',0)
        print(f'  待迁移账号数: {n}')
"

read -r -p "确认执行迁移？(y/N) " confirm
[ "$confirm" != "y" ] && echo "已取消。" && exit 0

echo "=== 执行迁移 ==="
update_cmd="$(python3 - <<'PY'
import json
inner = json.dumps({
    "update": "staff_account",
    "updates": [{"q": {"role": "pharmacy"}, "u": {"$set": {"role": "terminal"}}, "multi": True}],
}, ensure_ascii=False)
print(json.dumps([{"TableName": "staff_account", "CommandType": "UPDATE", "Command": inner}], ensure_ascii=False))
PY
)"
tcb db nosql execute --command "$update_cmd" --json 2>&1 | head -8

echo ""
echo "=== 验证：确认 role='pharmacy' 已清零 ==="
tcb db nosql execute --command "$count_cmd" --json 2>&1 | python3 -c "
import json,sys
d=json.load(sys.stdin)
for r in d.get('data',{}).get('results',[]):
    for x in (r if isinstance(r,list) else [r]):
        n=x.get('n')
        if isinstance(n,dict): n=n.get('\$numberInt',0)
        status = '✓ 已清零' if str(n)=='0' else f'⚠ 仍有 {n} 条'
        print(f'  {status}')
"
