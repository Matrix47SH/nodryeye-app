#!/usr/bin/env bash
# ============================================================
# 建云数据库索引（CloudBase CLI）
#
# 为什么需要：
#   wx-server-sdk 未暴露 createIndex，而 CloudBase 的 where+orderBy
#   缺索引时会全表扫描，线上查询直接超时（getPoints / getHomeData）。
#   本脚本走 tcb db nosql execute（Mongo 原生 createIndexes）来建。
#
# 索引定义来源：cloud/functions/ops/indexes.js（唯一权威源）
#   改索引只改那个文件，本脚本与 verify-indexes.js 都从那里读。
#
# 幂等：
#   - 同名同键 → 跳过
#   - 同名异键 → 先 drop 再重建（Mongo 不允许同名不同键共存）
#   - 异名同键 → 跳过（避免 IndexOptionsConflict）
#
# 用法：bash scripts/ensure-indexes.sh
# ============================================================
set -uo pipefail

ENV_ID="${ENV_ID:-cloud1-d0gvqdxr91c6cf63c}"
REGION="${REGION:-ap-shanghai}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

ok_count=0
skip_count=0
drop_count=0
fail_count=0

# 从索引定义文件读出 spec 列表：集合|索引名|唯一性|字段:方向,...
read_specs() {
  node -e "
const { COLLECTION_INDEXES } = require('$ROOT/cloud/functions/ops/indexes.js')
COLLECTION_INDEXES.forEach((g) => {
  g.indexes.forEach((ix) => {
    const fields = ix.keys.map((k) => k.field + ':' + (k.order === 'desc' ? -1 : 1)).join(',')
    console.log([g.name, ix.name, ix.unique ? 'true' : 'false', fields].join('|'))
  })
})
"
}

# 查询集合现有索引：每行一个 JSON（name / key / unique），保留线上字段顺序
existing_indexes() {
  local collection="$1"
  local cmd
  cmd="$(python3 - "$collection" <<'PY'
import json, sys
c = sys.argv[1]
inner = json.dumps({"listIndexes": c}, ensure_ascii=False)
print(json.dumps([{"TableName": c, "CommandType": "COMMAND", "Command": inner}], ensure_ascii=False))
PY
)"
  tcb db nosql execute --command "$cmd" --json 2>/dev/null \
    | python3 -c "
import json, sys

def num(v):
    # 方向值可能是 {\"\$numberInt\": \"1\"} 这样的嵌套对象
    if isinstance(v, dict):
        for k in ('\$numberInt', '\$numberDouble', '\$numberLong'):
            if k in v:
                return int(v[k])
        return 0
    try:
        return int(v)
    except Exception:
        return 0

try:
    d = json.load(sys.stdin)
    for r in d.get('data', {}).get('results', []):
        for idx in (r if isinstance(r, list) else [r]):
            name = idx.get('name')
            key = idx.get('key')
            if not name or not isinstance(key, dict):
                continue
            # 保留线上索引的字段顺序（Python dict 3.7+ 保序）
            norm = {kk: num(vv) for kk, vv in key.items()}
            print(json.dumps({'name': name, 'key': norm, 'unique': bool(idx.get('unique'))}, ensure_ascii=False))
except Exception:
    pass
"
}

# 集合是否存在
collection_exists() {
  local collection="$1"
  local cmd
  cmd="$(python3 - "$collection" <<'PY'
import json, sys
c = sys.argv[1]
inner = json.dumps({"listCollections": 1, "filter": {"name": c}}, ensure_ascii=False)
print(json.dumps([{"TableName": c, "CommandType": "COMMAND", "Command": inner}], ensure_ascii=False))
PY
)"
  tcb db nosql execute --command "$cmd" --json 2>/dev/null \
    | python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
    names = [x.get('name') for r in d.get('data', {}).get('results', []) for x in (r if isinstance(r, list) else [r])]
    sys.exit(0 if '$collection' in names else 1)
except SystemExit:
    raise
except Exception:
    sys.exit(1)
"
}

# 解析 'a:1,b:1' → {"a":1,"b":1}
#
# 注意：必须保留声明的字段顺序，不能排序。
# 复合索引的字段顺序决定查询能否用上前缀：
#   where({patient_id}) + orderBy(created_at desc) 需要 (patient_id, created_at)
#   排成 (created_at, patient_id) 就用不上 patient_id 前缀，退化成扫描。
build_key_json() {
  local spec="$1"
  python3 - "$spec" <<'PY'
import json, sys
key = {}
for part in sys.argv[1].split(','):
    f, _, d = part.partition(':')
    key[f] = int(d)
print(json.dumps(key))
PY
}

echo "环境: ${ENV_ID}  地域: ${REGION}"
echo ""

while IFS='|' read -r collection index_name unique field_spec; do
  [ -z "$collection" ] && continue

  # 集合不存在则跳过（需要先建表）
  if ! collection_exists "$collection"; then
    printf '  ○ %-26s 集合不存在，跳过\n' "${collection}.${index_name}"
    skip_count=$((skip_count+1))
    continue
  fi

  key_json="$(build_key_json "$field_spec")"

  # 线上已有同名索引？
  existing="$(existing_indexes "$collection" | python3 -c "
import json, sys
target = sys.argv[1]
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        row = json.loads(line)
    except Exception:
        continue
    if row.get('name') == target:
        print(json.dumps(row, ensure_ascii=False))
        break
" "$index_name")"

  if [ -n "$existing" ]; then
    same_key="$(python3 -c "
import json, sys
row = json.loads(sys.argv[1])
want = json.loads(sys.argv[2])
# dict == 会忽略顺序，复合索引必须逐位比对（顺序决定能否用上前缀）
print('1' if list(row['key'].items()) == list(want.items()) else '0')
" "$existing" "$key_json")"

    if [ "$same_key" = "1" ]; then
      printf '  ✓ %-26s 已存在\n' "${collection}.${index_name}"
      skip_count=$((skip_count+1))
      continue
    fi

    # 同名不同键 → drop 后重建
    printf '  ↻ %-26s 键不一致，重建\n' "${collection}.${index_name}"
    drop_cmd="$(python3 - "$collection" "$index_name" <<'PY'
import json, sys
collection, index_name = sys.argv[1:3]
inner = json.dumps({"dropIndexes": collection, "index": index_name}, ensure_ascii=False)
print(json.dumps([{"TableName": collection, "CommandType": "COMMAND", "Command": inner}], ensure_ascii=False))
PY
)"
    drop_out="$(tcb db nosql execute --command "$drop_cmd" --json 2>&1)"
    if echo "$drop_out" | grep -q '"ok"'; then
      drop_count=$((drop_count+1))
    else
      printf '  ✗ %-26s 删除旧索引失败: %s\n' "${collection}.${index_name}" "$(echo "$drop_out" | tr -d '\n' | cut -c1-160)"
      fail_count=$((fail_count+1))
      continue
    fi
  fi

  # 用 python 生成嵌套 JSON，避免 shell 转义把 key 里的引号弄坏
  cmd="$(python3 - "$collection" "$index_name" "$key_json" "$unique" <<'PY'
import json, sys
collection, index_name, key_json, unique = sys.argv[1:5]
index = {"key": json.loads(key_json), "name": index_name}
if unique == "true":
    index["unique"] = True
inner = json.dumps({"createIndexes": collection, "indexes": [index]}, ensure_ascii=False)
print(json.dumps([{"TableName": collection, "CommandType": "COMMAND", "Command": inner}], ensure_ascii=False))
PY
)"

  out="$(tcb db nosql execute --command "$cmd" --json 2>&1)"
  if echo "$out" | grep -q '"ok"'; then
    printf '  ✓ %-26s 已创建\n' "${collection}.${index_name}"
    ok_count=$((ok_count+1))
  else
    printf '  ✗ %-26s 失败: %s\n' "${collection}.${index_name}" "$(echo "$out" | tr -d '\n' | cut -c1-160)"
    fail_count=$((fail_count+1))
  fi
done < <(read_specs)

echo ""
echo "新建 ${ok_count} · 重建 ${drop_count} · 已存在/跳过 ${skip_count} · 失败 ${fail_count}"
[ "$fail_count" -gt 0 ] && exit 1
exit 0
