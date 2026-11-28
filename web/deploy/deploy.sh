#!/usr/bin/env bash
# ============================================================
# 不干眼星球 · 专业人士工作台部署脚本
#
# 用法：
#   ./deploy.sh pack                    仅打包（不连服务器）
#   ./deploy.sh check                   仅校验包完整性
#   ./deploy.sh deploy                  打包 + 校验 + 上传 + 验证
#
# 前置：
#   - 云开发「HTTP 访问服务」已开通，服务路径 = /dryeye，绑定云函数 api
#   - 已拿到该服务的分配域名（填入 UPSTREAM_HOST 环境变量）
#   - 服务器 SSH 可用（默认 root@120.26.138.254，可用 ~/.ssh/config 别名）
# ============================================================
set -euo pipefail

WEB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PACK_DIR="${WEB_DIR}/.deploy"
TARBALL="${PACK_DIR}/nodryeye-web.tar.gz"

# ---------- 服务器端路径 ----------
# 服务器上 nginx 跑在 Docker 容器 zocular-frontend 里，宿主没有 nginx。
# 静态目录与 nginx 配置都是 bind mount 进容器的。
REMOTE_ROOT="/opt/zocular"
REMOTE_DIR="${REMOTE_ROOT}/nodryeye/dist"      # → 容器 /usr/share/nginx/nodryeye
REMOTE_CONF="${REMOTE_ROOT}/nginx/nodryeye.conf" # → 容器 /etc/nginx/conf.d/nodryeye.conf
REMOTE_OVERRIDE="${REMOTE_ROOT}/docker-compose.override.yml" # compose 自动合并，不改主 compose
COMPOSE_DIR="${REMOTE_ROOT}"
FRONTEND_CONTAINER="zocular-frontend"

# ---------- 连接参数 ----------
SSH_HOST="${SSH_HOST:-120.26.138.254}"
SSH_USER="${SSH_USER:-root}"
SSH_TARGET="${SSH_USER}@${SSH_HOST}"

# ---------- 云开发 HTTP 访问服务 ----------
# 服务路径必须是 /dryeye（不能是 /api，见 nginx.conf.template 注释）
UPSTREAM_HOST="${UPSTREAM_HOST:-cloud1-d0gvqdxr91c6cf63c-1500434417.ap-shanghai.app.tcloudbase.com}"
DOMAIN="nodryeye.zocular.cn"

# ---------- 输出 helpers ----------
info()  { printf '\033[36m▸\033[0m %s\n' "$*"; }
ok()    { printf '\033[32m✓\033[0m %s\n' "$*"; }
fail()  { printf '\033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }

# ---------- 1. 打包 ----------
do_pack() {
  info "打包网页文件 → ${TARBALL}"
  rm -rf "${PACK_DIR}"
  mkdir -p "${PACK_DIR}/dist"

  # 官网落地页（来自 Trae 导出，web/landing/ 是其部署副本）
  cp -R "${WEB_DIR}/landing/." "${PACK_DIR}/dist/"

  # 专业人士工作台（app.html 是外壳；index.html 现在是官网落地页）
  for item in app.html login.html css js lib; do
    [ -e "${WEB_DIR}/${item}" ] && cp -R "${WEB_DIR}/${item}" "${PACK_DIR}/dist/"
  done

  [ -f "${WEB_DIR}/favicon.ico" ] && cp "${WEB_DIR}/favicon.ico" "${PACK_DIR}/dist/" || true

  # 生成 nginx 配置（替换上游域名）
  sed "s#|UPSTREAM_HOST|#${UPSTREAM_HOST}#g" \
      "${WEB_DIR}/deploy/nginx.conf.template" > "${PACK_DIR}/dist/nginx.conf"

  tar -czf "${TARBALL}" -C "${PACK_DIR}/dist" .
  ok "打包完成（$(du -h "${TARBALL}" | cut -f1)）"
}

# ---------- 2. 校验 ----------
do_check() {
  info "校验部署包完整性"

  [ -f "${TARBALL}" ] || fail "找不到 ${TARBALL}，请先执行 pack"

  local tmp
  tmp="$(mktemp -d)"
  tar -xzf "${TARBALL}" -C "${tmp}"

  for f in \
    index.html robots.txt sitemap.xml \
    assets/favicon.svg assets/hero-illustration.svg assets/photo-rest.jpg \
    app.html login.html \
    lib/api.js lib/theme.css lib/mock.js \
    js/app.js js/login.js js/views/dashboard.js \
    css/app.css css/login.css ; do
    [ -f "${tmp}/${f}" ] || fail "缺少 ${f}"
  done

  info "检查静态引用完整性"
  local missing
  missing=$(grep -oE '(href|src)="[^"]+"' "${tmp}"/*.html \
    | sed -E 's/.*="([^"]+)".*/\1/' \
    | grep -vE '^(https?:|//|#|data:)' \
    | sort -u \
    | while read -r ref; do
        clean="${ref%%\?*}"
        [ -z "${clean}" ] && continue
        if [ ! -e "${tmp}${clean}" ] && [ ! -e "${tmp}/${clean#/}" ]; then
            echo "${ref}"
        fi
      done)

  # 小程序二维码允许暂时缺失（弹窗有兜底文案），但必须显式告警
  optional="assets/miniprogram-qrcode.png"
  still_missing=""
  for m in ${missing}; do
    if [ "${m}" = "${optional}" ]; then
      info "⚠️  缺少 ${optional} —— 干眼星人扫码弹窗将显示兜底文案"
    else
      still_missing="${still_missing} ${m}"
    fi
  done
  if [ -n "${still_missing}" ]; then
    fail "以下引用指向不存在的文件：
${still_missing}"
  fi
  ok "静态引用完整"

  if grep -rqE "OPS_KEY|TOKEN_SECRET" "${tmp}" 2>/dev/null; then
    fail "部署包内含密钥字面量，拒绝发布"
  fi
  ok "无密钥泄露"

  info "检查生产模式配置"
  grep -q "isLocalEnv" "${tmp}/lib/api.js" || fail "api.js 缺少本地/线上环境判定"

  info "检查登录态落盘（live 模式必须写 token，否则登录后被弹回登录页）"
  grep -q "persistSession" "${tmp}/lib/api.js" \
    || fail "api.js 缺少 persistSession —— live 模式不会保存 token，登录必成死循环"

  info "检查落地页（官网）内容正确性"
  grep -q "<title>不干眼星球 - 让每一双眼睛都被温柔守护</title>" "${tmp}/index.html" \
    || fail "index.html title 不是预期的官网标题"
  grep -q 'rel="canonical" href="https://nodryeye.zocular.cn/"' "${tmp}/index.html" \
    || fail "index.html canonical 未指向 https://nodryeye.zocular.cn/"
  grep -q "把干眼管理" "${tmp}/index.html" \
    || fail "index.html 缺少首屏主文案"
  if grep -rq "traesite.cn" "${tmp}"; then
    fail "发布包内仍残留 traesite.cn 旧域名引用"
  fi
  ok "落地页内容正确（标题 / canonical / 首屏文案 / 无旧域名残留）"

  info "检查导航登录入口（干眼星人扫码 / 专业人士直达工作台）"
  grep -q 'id="loginBtn"' "${tmp}/index.html" \
    || fail "index.html 缺少导航「登录」按钮"
  grep -q 'id="loginPatientBtn"' "${tmp}/index.html" \
    || fail "index.html 缺少「干眼星人登录」入口"
  grep -q 'href="/login.html"' "${tmp}/index.html" \
    || fail "index.html 缺少「专业人士登录」直达 /login.html 的入口"
  grep -q 'id="qrModal"' "${tmp}/index.html" \
    || fail "index.html 缺少小程序二维码弹窗"
  grep -q 'src="assets/miniprogram-qrcode.png"' "${tmp}/index.html" \
    || fail "index.html 二维码图片引用被改掉了"
  ok "导航登录入口齐全"

  info "检查工作台命名与跳转（医生端工作台 → 专业人士工作台）"
  grep -q "专业人士工作台" "${tmp}/app.html" \
    || fail "app.html 缺少「专业人士工作台」品牌名"
  grep -q "专业人士工作台" "${tmp}/login.html" \
    || fail "login.html 缺少「专业人士工作台」品牌名"
  if grep -rq "医生端工作台" "${tmp}/app.html" "${tmp}/login.html"; then
    fail "发布包内仍残留「医生端工作台」旧命名"
  fi
  if grep -q "location.href = '/index.html'" "${tmp}/js/login.js"; then
    fail "js/login.js 登录后仍跳 /index.html —— 该路径现在是官网落地页，应跳 /app.html"
  fi
  grep -q "location.href = '/app.html'" "${tmp}/js/login.js" \
    || fail "js/login.js 登录后未跳 /app.html"
  ok "工作台命名与跳转正确"

  rm -rf "${tmp}"
  ok "部署包校验通过"
}

# ---------- 3b. 确保 frontend 容器挂载 nodryeye 静态目录 + nginx 配置 ----------
# ⚠️ 必须是「单文件」挂载：主站 default.conf 烘在镜像里，
#    整个 conf.d 目录挂载会把它遮蔽掉 → 主站 500。
# 用 docker-compose.override.yml（compose 自动合并），不修改主 compose 文件。
ensure_frontend_mounts() {
  info "检查 frontend 容器挂载（nodryeye 静态目录 + nginx 配置）"

  info "上传 docker-compose.override.yml → ${REMOTE_OVERRIDE}"
  scp "${WEB_DIR}/deploy/docker-compose.override.yml" "${SSH_TARGET}:${REMOTE_OVERRIDE}" \
    || fail "compose overlay 上传失败"

  local merged
  merged=$(ssh "${SSH_TARGET}" "cd '${COMPOSE_DIR}' && docker compose config 2>/dev/null \
      | grep -cE 'nodryeye/(dist)|nginx/nodryeye.conf'" || true)
  [ "${merged}" -ge 2 ] || fail "compose 合并结果里没有 nodryeye 挂载，中止（未重建容器）"
  ok "compose 合并校验通过（主站挂载保持不变）"
}

# ---------- 3. 上传 + 验证 ----------
do_deploy() {
  do_pack
  do_check

  info "连接服务器 ${SSH_TARGET}"
  ssh -o StrictHostKeyChecking=accept-new "${SSH_TARGET}" 'echo connected' >/dev/null \
    || fail "SSH 连接失败"

  info "上传静态文件 → ${REMOTE_DIR}"
  # ⚠️ 必须「原地覆盖」而不是 mv 目录：
  #    REMOTE_DIR 是 bind mount 进容器的，mv 掉目录会让容器仍指向旧 inode，
  #    结果容器里目录变空、站点 500。回滚请用 git/备份文件，不是 mv。
  ssh "${SSH_TARGET}" "mkdir -p '${REMOTE_DIR}'"
  tar -czf - -C "${PACK_DIR}/dist" index.html robots.txt sitemap.xml assets app.html login.html css js lib \
    | ssh "${SSH_TARGET}" "tar -xzf - -C '${REMOTE_DIR}' && find '${REMOTE_DIR}' -name '._*' -delete"
  ok "文件已发布"

  info "上传 nginx 配置 → ${REMOTE_CONF}"
  ssh "${SSH_TARGET}" "mkdir -p '${REMOTE_ROOT}/nginx'"
  scp "${PACK_DIR}/dist/nginx.conf" "${SSH_TARGET}:${REMOTE_CONF}" \
    || fail "nginx 配置上传失败"

  ensure_frontend_mounts

  info "重建 frontend 容器（让新挂载生效）"
  # --no-build：确保用现有镜像，不触发 rebuild（rebuild 会用宿主的 nginx.conf 覆盖镜像里的 default.conf）
  ssh "${SSH_TARGET}" "cd '${COMPOSE_DIR}' && docker compose up -d frontend --force-recreate --no-build" \
    || fail "frontend 容器重建失败"
  ok "frontend 容器已重建"

  info "校验并重载 nginx（容器 ${FRONTEND_CONTAINER}）"
  ssh "${SSH_TARGET}" "docker exec ${FRONTEND_CONTAINER} nginx -t" \
    || fail "nginx 配置校验失败，请检查 ${REMOTE_CONF}"
  ssh "${SSH_TARGET}" "docker exec ${FRONTEND_CONTAINER} nginx -s reload" \
    || fail "nginx 重载失败"
  ok "nginx 已重载"

  info "校验挂载确实生效"
  ssh "${SSH_TARGET}" "docker exec ${FRONTEND_CONTAINER} ls -la /etc/nginx/conf.d/" \
    || fail "无法读取容器 conf.d"
  ssh "${SSH_TARGET}" "docker exec ${FRONTEND_CONTAINER} ls /usr/share/nginx/nodryeye/" \
    || fail "静态目录未挂载进容器"

  info "验证"
  sleep 2
  local health
  health=$(curl -sS --max-time 10 "https://${DOMAIN}/healthz" 2>/dev/null || echo "")
  [ "${health}" = "ok" ] && ok "健康检查通过" || fail "健康检查未通过（期望 ok）"

  local api_result
  api_result=$(curl -sS --max-time 15 -o /dev/null -w "%{http_code}" \
    "https://${DOMAIN}/api/me" 2>/dev/null || echo "ERR")
  if [ "${api_result}" = "401" ]; then
    ok "API 反代正常（401 = 未带 token，符合预期）"
  else
    fail "API 返回 ${api_result}（401 才是预期；请检查上游地址与路径路由）"
  fi

  ok "部署完成"
}

case "${1:-}" in
  pack)   do_pack ;;
  check)  do_check ;;
  deploy) do_deploy ;;
  *)      echo "用法：$0 {pack|check|deploy}"; exit 1 ;;
esac
