#!/usr/bin/env bash
# ============================================================
# 建云数据库索引（CloudBase CLI）
#
# 为什么需要：
#   wx-server-sdk 未暴露 createIndex，而 CloudBase 的 where+orderBy
#   缺索引时会全表扫描，线上查询直接超时（getPoints / getHomeData）。
#   本脚本走 tcb db nosql execute（Mongo 原生 createIndexes）来建。
#
# 幂等：已存在的索引会报 IndexOptionsConflict / IndexKeySpecsConflict，
#       脚本会先 listIndexes 比对，已存在的跳过。
#
# 用法：bash scripts/ensure-indexes.sh
# ============================================================
set -uo pipefail

ENV_ID="${ENV_ID:-cloud1-d0gvqdxr91c6cf63c}"
REGION="${REGION:-ap-shanghai}"

ok_count=0
skip_count=0
fail_count=0

# 集合 索引名 唯一性 字段:方向 ...
INDEX_SPECS=(
  "points_log|openid_role_created|false|_openid:1,role:1,created_at:-1"
  "points_log|openid_date|false|_openid:1,date:1"
  "day_status|openid_date|false|_openid:1,date:1"
  "symptom_record|openid_created|false|_openid:1,created_at:-1"
  "intervention_record|openid_created|false|_openid:1,created_at:-1"
  "patient_profile|openid_unique|true|_openid:1"
  "patient_profile|user_code_unique|true|user_code:1"
  "patient_profile|org_id|false|org_id:1"
  "patient_profile|doctor_id|false|doctor_id:1"
  "staff_account|phone_unique|true|phone:1"
  "staff_account|role_org_status|false|role:1,org_id:1,status:1"
  "organization|type_status|false|type:1,status:1"
  "doctor_patient_binding|doctor_status|false|doctor_id:1,status:1"
  "doctor_patient_binding|patient_status|false|patient_id:1,status:1"
  "message_thread|doctor_last|false|doctor_id:1,last_message_at:-1"
  "message_thread|patient_last|false|patient_id:1,last_message_at:-1"
  "message|thread_created|false|thread_id:1,created_at:1"
  "care_plan|patient_status|false|patient_id:1,status:1"
  "care_plan|doctor_id|false|doctor_id:1"
  "product|org_status|false|org_id:1,status:1"
  "patient_product_usage|org_status|false|org_id:1,status:1"
  "patient_product_usage|patient_id|false|patient_id:1"
  "patient_product_usage|next_purchase_date|false|next_purchase_date:1"
  "audit_log|actor_created|false|actor_id:1,created_at:-1"
  "points_account|openid_role|false|_openid:1,role:1"
  "categories|key_unique|true|key:1"
  "categories|status_created|false|status:1,created_at:1"
  "custom_items|status_created|false|status:1,created_at:1"
  "custom_items|creator_status|false|created_by:1,status:1"
  "terminal|org_id|false|org_id:1"
  "terminal|province_city|false|province:1,city:1"
  "patient_terminal|patient_id|false|patient_id:1"
  "patient_terminal|terminal_id|false|terminal_id:1"
  "medical_report|openid_created|false|_openid:1,created_at:-1"
  "onboarding_slide|enabled_order|false|enabled:1,order:1"
)

# 查询集合现有索引：输出索引名（每行一个）+ 键 JSON（每行一个，逗号分隔）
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
import json,sys

def num(v):
    # 方向值可能是 {\"\$numberInt\": \"1\"} 这样的嵌套对象
    if isinstance(v, dict):
        for k in ('\$numberInt','\$numberDouble','\$numberLong'):
            if k in v: return int(v[k])
        return 0
    try: return int(v)
    except Exception: return 0

try:
    d=json.load(sys.stdin)
    out_names=[]; out_keys=[]
    for r in d.get('data',{}).get('results',[]):
        for idx in (r if isinstance(r,list) else [r]):
            n=idx.get('name')
            if n: out_names.append(n)
            k=idx.get('key')
            if isinstance(k,dict):
                norm={kk:num(vv) for kk,vv in k.items()}
                out_keys.append(json.dumps(norm,sort_keys=True))
    print('NAMES:'+'|'.join(out_names))
    print('KEYS:'+'|'.join(out_keys))
except Exception:
    print('NAMES:')
    print('KEYS:')
"
}

# 取索引名列表
index_names() { existing_indexes "$1" | sed -n 's/^NAMES://p' | tr '|' '\n' | grep -v '^$'; }

# 取键列表（规范化 JSON）
index_keys() { existing_indexes "$1" | sed -n 's/^KEYS://p' | tr '|' '\n' | grep -v '^$'; }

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
import json,sys
try:
    d=json.load(sys.stdin)
    names=[x.get('name') for r in d.get('data',{}).get('results',[]) for x in (r if isinstance(r,list) else [r])]
    sys.exit(0 if '$collection' in names else 1)
except SystemExit:
    raise
except Exception:
    sys.exit(1)
"
}

# 解析 'a:1,b:1' → {"a":1,"b":1}
build_key_json() {
  local spec="$1"
  # 用 python 生成并按字母序排序，与 index_keys 的规范化格式保持一致
  python3 - "$spec" <<'PY'
import json, sys
spec = sys.argv[1]
key = {}
for part in spec.split(','):
    f, _, d = part.partition(':')
    key[f] = int(d)
print(json.dumps(key, sort_keys=True))
PY
}

echo "环境: ${ENV_ID}  地域: ${REGION}"
echo ""

for spec in "${INDEX_SPECS[@]}"; do
  IFS='|' read -r collection index_name unique field_spec <<< "$spec"

  # 集合不存在则跳过（需要先建表）
  if ! collection_exists "$collection"; then
    printf '  ○ %-26s 集合不存在，跳过\n' "${collection}.${index_name}"
    skip_count=$((skip_count+1))
    continue
  fi

  # 已存在则跳过（按索引名）
  if index_names "$collection" | grep -qx "$index_name"; then
    printf '  ✓ %-26s 已存在\n' "${collection}.${index_name}"
    skip_count=$((skip_count+1))
    continue
  fi

  # 同键但名字不同的索引也算已建（避免 IndexOptionsConflict 重复报错）
  key_json="$(build_key_json "$field_spec")"
  if index_keys "$collection" | grep -qxF "$key_json"; then
    printf '  ✓ %-26s 同键索引已存在\n' "${collection}.${index_name}"
    skip_count=$((skip_count+1))
    continue
  fi

  unique_field=""
  [ "$unique" = "true" ] && unique_field=',"unique":true'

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
done

echo ""
echo "新建 ${ok_count} · 已存在/跳过 ${skip_count} · 失败 ${fail_count}"
[ "$fail_count" -gt 0 ] && exit 1
exit 0
