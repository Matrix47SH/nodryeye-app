#!/usr/bin/env bash
# ============================================================
# 建云数据库集合（CloudBase CLI）
#
# 为什么要走 CLI：
#   ops.create 云函数走 wx-server-sdk 的 createCollection，
#   一次调用要遍历全部集合，且在冷启动时容易超时。
#   CLI 直连更稳，也方便只建单个集合。
#
# 幂等：已存在的集合跳过。
#
# 用法：bash scripts/ensure-collections.sh [集合名...]
#       不带参数则建脚本内列出的全部集合。
# ============================================================
set -uo pipefail

# 需要存在的集合（含上一轮新增的）
COLLECTIONS=(
  organization
  staff_account
  invite_code
  patient_profile
  doctor_patient_binding
  message_thread
  message
  care_plan
  product
  patient_product_usage
  audit_log
  points_account
  points_log
  symptom_record
  intervention_record
  day_status
  user_settings
  weekly_report
  feedback
  feature_request
  categories
  custom_items
  terminal
  patient_terminal
  medical_report
  onboarding_slide
  intervention_item
  patient_access_grant
  patient_prescription
  terminal_report
  upload_chunk
  slide_favorite
)

# 传入参数时只用这些
if [ $# -gt 0 ]; then
  COLLECTIONS=("$@")
fi

ok_count=0
skip_count=0
fail_count=0

for c in "${COLLECTIONS[@]}"; do
  cmd="$(python3 - "$c" <<'PY'
import json, sys
c = sys.argv[1]
inner = json.dumps({"create": c}, ensure_ascii=False)
print(json.dumps([{"TableName": c, "CommandType": "COMMAND", "Command": inner}], ensure_ascii=False))
PY
)"

  out="$(tcb db nosql execute --command "$cmd" --json 2>&1)"
  if echo "$out" | grep -q '"ok"'; then
    printf '  ✓ %-24s 已创建\n' "$c"
    ok_count=$((ok_count+1))
  elif echo "$out" | grep -qiE 'already exists|exists|duplicate'; then
    printf '  · %-24s 已存在\n' "$c"
    skip_count=$((skip_count+1))
  else
    printf '  ✗ %-24s 失败: %s\n' "$c" "$(echo "$out" | tr -d '\n' | cut -c1-150)"
    fail_count=$((fail_count+1))
  fi
done

echo ""
echo "新建 ${ok_count} · 已存在 ${skip_count} · 失败 ${fail_count}"
[ "$fail_count" -gt 0 ] && exit 1
exit 0
