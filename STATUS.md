# dryeye-app（不干眼星球 · 医生端工作台）· Deploy Status

🟢 Production live — <https://nodryeye.zocular.cn>

> 4 色 4 态：🔴 有 bug / 失能 · 🔵 本地修改中 · 🟡 已 commit/待发布 · 🟢 真实世界生效
> 本项目当前 **🟢**：站点已上线，HTTPS 正常，登录 + 看板 + 患者 + 会话全部走真实云函数数据。
>
> **2026-11-27 18:35 更新**：证书改为**一张三域名合并证书**（cert-name `zocular.cn`），
> compose 挂载改用**单文件 + override 文件**。详见下方 Timeline 与 Infra Notes。
>
> **2026-11-27 18:58 更新**：站点变成**两站合一** ——
> `/` 是官网落地页（Trae 设计导出），`/app.html` + `/login.html` 是**专业人士工作台**
> （原「医生端工作台」，已改名）。CSP 按路径分档；CSS/JS 改为每次回源校验。
>
> **2026-11-28 01:20 更新**：导航栏加「登录」入口 ——
> **干眼星人登录** → 弹小程序二维码（**二维码图片还差一张**，见 Pending）；
> **专业人士登录**（药店 / 经销商 / 医生）→ 直达 `/login.html` 工作台。

## Timeline

- 2026-11-27 12:06 — 🟢 Codex · 签发 `nodryeye.zocular.cn` Let's Encrypt 证书（DNS-01 / 阿里云，宿主 certbot）
- 2026-11-27 12:11 — 🟢 Codex · 开通云开发「HTTP 访问服务」，服务路径 `/dryeye` → 云函数 `api`
- 2026-11-27 12:13 — 🟢 Codex · 写 `/opt/zocular/nginx/nodryeye.conf`，docker-compose 增加两个 bind mount
- 2026-11-27 12:13 — 🟢 Codex · `docker compose up -d frontend`，主站无回归（www.zocular.cn 200）
- 2026-11-27 12:16 — 🔴 Codex · 发现真 bug：live 模式登录不落盘 token → 登录成功后被弹回登录页（死循环）
- 2026-11-27 12:16 — 🟡 Codex · 修 `web/lib/api.js`（新增 `persistSession`），`scripts/test-web-live.js` 21/21 通过
- 2026-11-27 12:18 — 🟢 Codex · 重新发布静态文件 → 浏览器实测登录成功，看板/患者/会话均渲染真实数据
- 2026-11-27 12:22 — 🟢 Codex · 重写 `web/deploy/{deploy.sh,nginx.conf.template,README.md}` 对齐真实架构，脚本端到端跑通
- 2026-11-27 12:22 — 🟢 Codex · 修 `~/.ssh/config`（`zocular-ecs` 别名同时匹配 IP，`root@120.26.138.254` 直连可用）
- 2026-11-27 18:20 — 🔴 Codex · 接手任务书 `web/deploy/CODEX-TASK.md`。**发现任务书前提全错**：宿主没有 nginx（跑在 Docker 容器 `zocular-frontend`），certbot 用的是 **DNS-01 `dns-aliyun`** 不是 webroot/nginx/standalone。任务书里的方式 A/B/C 全部会失败
- 2026-11-27 18:22 — 🔴 Codex · 定位失能根因：12:13 那次「compose 加挂载」被**回滚**（备份与当前文件逐字节相同），12:35 重建容器时挂载没了 → `nodryeye.zocular.cn` HTTPS 无响应。**回滚原因推测**：整目录挂载 `./nginx` 会遮蔽镜像里的 `default.conf` → 主站 500
- 2026-11-27 18:24 — 🔵 Codex · 备份 `/etc/letsencrypt`（live+renewal+archive）到 `/root/letsencrypt-backup-20261127-182439`
- 2026-11-27 18:25 — 🟢 Codex · 签发**三域名合并证书**：`certbot certonly --cert-name zocular.cn --expand --authenticator dns-aliyun -d zocular.cn -d www.zocular.cn -d nodryeye.zocular.cn`。DNS-01 全程不碰 80 端口，**主站 nginx 配置零改动、无中断**。SAN 三域名齐全，有效期延到 2027-02-25
- 2026-11-27 18:27 — 🔵 Codex · 重写 `web/deploy/nginx.conf.template`（恢复 `|UPSTREAM_HOST|` 占位符 + `/dryeye/` 服务路径 + 容器内路径）；新增 `web/deploy/docker-compose.override.yml`
- 2026-11-27 18:28 — 🟢 Codex · `bash web/deploy/deploy.sh deploy` 全绿。**关键改法：单文件挂载** `./nginx/nodryeye.conf:/etc/nginx/conf.d/nodryeye.conf:ro`（不遮蔽 `default.conf`），挂载声明走 override 文件（主 `docker-compose.yml` 零改动）。重建 frontend 容器后 `nginx -t` 通过
- 2026-11-27 18:29 — 🟢 Codex · 7 项验证全绿 + 主站无回归 + 4 个业务接口带 token 全部 200 真实数据
- 2026-11-27 18:32 — 🟢 Codex · 删除冗余的单域名证书 `nodryeye.zocular.cn`（已被合并证书覆盖，回收 LE 额度）
- 2026-11-27 18:50 — 🔵 Codex · Harry 要求：①「医生端工作台」→「**专业人士工作台**」；② `nodryeye.zocular.cn` 首页换成 Trae 导出的官网落地页（`37lgsynuc3vwc3ed916.traesite.cn`，与附件包逐字节一致）
- 2026-11-27 18:52 — 🔵 Codex · 结构调整：`web/index.html`（工作台外壳）→ **`web/app.html`**；Trae 落地页入 `web/landing/`；`js/login.js` 登录后跳转 3 处改 `/app.html`；落地页与工作台各自加 favicon
- 2026-11-27 18:53 — 🟢 Codex · 首次发布落地页后浏览器实测 **77 条 CSP 错误** —— 内联 `<style>`/`style=`/`<script>` 全被严格 CSP 拦掉，页面动效与交互失效。**这是上一轮加的 CSP 头导致的**
- 2026-11-27 18:54 — 🟢 Codex · CSP 改用 `map $uri` 按路径分档：落地页放开 `style-src/script-src 'unsafe-inline'`，工作台（渲染患者数据）保持严格。浏览器复测 **0 报错**
- 2026-11-27 18:55 — 🔵 Codex · 浏览器实测登录后落到 `/index.html`（官网）而非 `/app.html` —— 查出 `js/login.js` 被 `expires 1h` 缓存，浏览器仍在跑旧版跳转。**服务端 curl 全绿也发现不了**
- 2026-11-27 18:56 — 🟢 Codex · CSS/JS 缓存策略改 `expires -1`（`no-cache` + ETag，每次回源校验 → 部署即生效）；图片/SVG 仍 7d。清缓存复测：登录 → `/app.html` → 看板渲染真实数据，**0 报错**
- 2026-11-27 18:57 — 🟢 Codex · nginx `location /` 回退由 `/index.html` 改 `=404`（落地页有 sitemap/robots，爬虫撞软 404 对 SEO 不利；工作台用哈希路由，不需要服务端回退）
- 2026-11-28 01:10 — 🔵 Codex · Harry 要求导航栏加「登录」按钮：干眼星人 → 弹微信小程序二维码；专业人士（药店/经销商/医生）→ 直跳网页登录。改 Trae 源 `dryeye-planet-site/public/index.html`
- 2026-11-28 01:12 — 🔴 Codex · 小程序码生成受阻：仓库/服务器/云函数**都没有小程序 AppSecret**；`cloud.openapi.wxa.getwxacodeunlimit` 报 `invalid wx openapi access_token`（CloudBase 环境是用 tcb CLI 建的，**没和小程序绑定微信凭据**）；开发者工具 `cli preview` 的码是临时预览链接（实测 404）
- 2026-11-28 01:16 — 🟢 Codex · 导航「登录」下拉 + 二维码弹窗上线（Trae 源 → `web/landing/` → deploy.sh）。弹窗在缺码时显示兜底文案
- 2026-11-28 01:18 — 🔴 Codex · 抓到真 bug：弹窗 HTML 放在 `<script>` **之后**，脚本执行时元素还不存在 → `qrModal` 为 null、弹窗点了没反应。已把弹窗挪到脚本之前，并把绑定改成顺序无关（DOMContentLoaded 兜底）
- 2026-11-28 01:20 — 🟢 Codex · 浏览器实测通过；移动端 375px 无溢出；`deploy.sh` 加了登录入口断言；临时云函数 `tmpqrcode` **已删除**

## Pending Deploy Steps

- [x] DNS A 记录（万网）→ 120.26.138.254
- [x] Let's Encrypt 证书（nodryeye.zocular.cn，到期 2027-02-25，自动续期）
- [x] 云开发 HTTP 访问服务（`/dryeye` → `api`）
- [x] nginx server 块 + 静态文件
- [x] curl / 浏览器冒烟通过

## Latest Verification

- 2026-11-27 12:20 — `curl -s https://nodryeye.zocular.cn/healthz` → `ok` ✅
- 2026-11-27 12:20 — `curl -s https://nodryeye.zocular.cn/api/me` → `401 {"ok":false,"message":"未登录或登录已过期"}` ✅（反代到云函数）
- 2026-11-27 12:20 — `POST /api/auth/login`（13900000001）→ `200 {"ok":true,"data":{"token":...}}` ✅
- 2026-11-27 12:20 — 带 token `GET /api/doctor/stats` → `pendingMessages:1, patientCount:1, medianResponseMinutes:1` ✅
- 2026-11-27 12:20 — 带 token `GET /api/doctor/patients` / `/api/doctor/threads` → 真实数据 ✅
- 2026-11-27 12:21 — 浏览器实测：登录 → 工作台看板渲染（依从性分布 + 高发时段图表）→ 我的患者（1 位）→ 咨询消息（1 条会话 / 3 条未读）✅
- 2026-11-27 12:22 — `curl -sI https://www.zocular.cn/` → `200` ✅（主站无回归）
- 2026-11-27 12:22 — `node scripts/test-web-live.js` → 通过 21 / 失败 0 ✅
- 2026-11-27 12:22 — `bash web/deploy/deploy.sh deploy` → 打包/校验/上传/重载/冒烟 全绿 ✅

### 2026-11-27 18:29 复验（合并证书 + 单文件挂载方案）

- `curl -sI http://nodryeye.zocular.cn/` → `HTTP/1.1 301 Moved Permanently` ✅
- `curl -sI https://nodryeye.zocular.cn/` → `HTTP/2 200`（content-length 1873）✅
- TLS 证书（按 `nodryeye.zocular.cn` SNI 取）→ `CN=zocular.cn`，SAN = `nodryeye.zocular.cn, www.zocular.cn, zocular.cn`，有效期 2027-02-25 ✅
- `curl -s https://nodryeye.zocular.cn/healthz` → `ok` ✅
- 静态资源 → `login.html 200` / `lib/api.js 200` / `index.html 200` / `css/app.css 200` / `js/app.js 200` ✅
- `curl -s https://nodryeye.zocular.cn/api/me` → `401 {"ok":false,"message":"未登录或登录已过期"}` ✅
- `POST /api/auth/login`（13900000001）→ `200 {"ok":true,"data":{"token":"...","role":"doctor","name":"林医生"}}` ✅
- 主站 → `https://www.zocular.cn/` = `HTTP/2 200`；`https://zocular.cn/` = `301 → www`；`/geo/` 200、`/search/` 200、`/professionals` 301→`/professionals/`（目录斜杠自动补全，原有行为）✅
- 带 token 业务接口 → `/api/me` 200、`/api/doctor/stats` 200（patientCount 1）、`/api/doctor/patients` 200、`/api/doctor/threads` 200 ✅
- `docker exec zocular-frontend nginx -t` → `syntax is ok / test is successful`（仅 `listen ... http2` 弃用警告，主站 default.conf 同样有，非新增）✅
- `certbot renew --dry-run --cert-name zocular.cn` → staging 环境三域名 DNS-01 全部 `status: valid` ✅

### 2026-11-27 18:58 复验（落地页 + 专业人士工作台）

**官网落地页（DEPLOY.md 清单）**
- `GET /` → 200，`<title>不干眼星球 - 让每一双眼睛都被温柔守护</title>` ✅
- `canonical` → `https://nodryeye.zocular.cn/` ✅；`traesite.cn` 残留 = **0** ✅
- 首屏主文案「把干眼管理」命中 ✅
- `assets/hero-illustration.svg` / `assets/photo-rest.jpg` / `assets/favicon.svg` / `robots.txt` / `sitemap.xml` → **全部 200** ✅
- 浏览器实测：左侧标题+两个按钮、右侧星球插画+两张浮层卡片 —— 与设计稿一致；控制台 **0 报错** ✅

**专业人士工作台**
- `/login.html` → 200，标题 `专业人士工作台 · 不干眼星球`，H1 `专业人士工作台`，眉标 `SIGN IN · 专业人士` ✅
- `/app.html` → 200，侧栏副标题 `专业人士工作台` ✅；全站「医生端工作台」残留 = **0** ✅
- 浏览器真实登录（13900000001）→ 落到 **`/app.html`** → 看板渲染真实数据（待回复咨询 0 / 我的患者 1 / 响应中位 1 分钟 / 依从性分布 / 高发时段图），控制台 **0 报错** ✅
- `GET /api/me`（无 token）→ `401 {"ok":false,"message":"未登录或登录已过期"}` ✅
- 未知路径 → **404**（不再是软 404）✅

**缓存头**
- `js/login.js` → `cache-control: no-cache` + ETag（每次回源校验）✅
- `assets/*.svg` → `max-age=604800` ✅；`index.html` → `no-cache` ✅

**主站无回归**：`/` `/geo/` `/search/` `/professionals/` `/products/` `/robots.txt` `/sitemap.xml` `/api/v1/public/news` 全部 200；`zocular.cn` → 301 → `www` ✅

### 2026-11-28 01:20 复验（导航登录入口）

- 导航「登录」按钮可见 ✅；点击展开下拉，两项文案：
  `干眼星人登录 / 微信扫一扫 · 进入小程序记录干眼日记`、
  `专业人士登录 / 药店 / 经销商 / 医生 · 进入工作台` ✅
- 「专业人士登录」`href="/login.html"` → 200，工作台标题 `专业人士工作台` ✅
- 「干眼星人登录」→ 弹窗打开 ✅，标题「微信扫一扫，进入「不干眼星球」」，
  body 滚动锁定 ✅，点遮罩关闭 ✅，Esc 关闭 ✅
- 二维码图**尚未接入**，弹窗显示兜底：「小程序二维码接入中 / 现在也可以直接在微信搜索小程序「不干眼星球」」
- 落地页原有内容零破坏：title / canonical / 首屏主文案 / traesite.cn 残留 0 ✅
- 移动端 375px：`docScrollW=360 ≤ 375`，登录按钮 204–252px，无溢出 ✅
- 主站 7 个路径全部 200 ✅

## Infra Notes（别再踩）

| 项 | 值 |
|---|---|
| 服务器 | `120.26.138.254`（Ubuntu 26.04），SSH 别名 `zocular-ecs` = `root@120.26.138.254` |
| nginx | **只在 Docker 容器 `zocular-frontend` 里**，宿主无 nginx 二进制 |
| 静态文件 | 宿主 `/opt/zocular/nodryeye/dist` → 容器 `/usr/share/nginx/nodryeye` |
| nginx 配置 | 宿主 `/opt/zocular/nginx/nodryeye.conf` → 容器 `/etc/nginx/conf.d/nodryeye.conf` |
| 主站配置 | `/opt/zocular/nginx.conf` **烘进镜像**（`Dockerfile.frontend` COPY），改它要 rebuild 镜像 |
| 上游 | `https://cloud1-d0gvqdxr91c6cf63c-1500434417.ap-shanghai.app.tcloudbase.com/dryeye` |
| 证书 | **`/etc/letsencrypt/live/zocular.cn/`**（cert-name `zocular.cn`，SAN = 三域名合并，certbot dns-aliyun 自动续期 + deploy hook 自动 reload nginx） |
| compose 叠加 | `/opt/zocular/docker-compose.override.yml`（compose 自动合并，主 `docker-compose.yml` 零改动） |
| 站点结构 | `/` = 官网落地页（`web/landing/`）· `/app.html` + `/login.html` = 专业人士工作台 |
| 落地页来源 | Trae 导出 `37lgsynuc3vwc3ed916.traesite.cn` → `web/landing/`（部署副本，改文案回 Trae 源改完重导） |
| CSP | 按路径分档（`map $uri`）：落地页放开 `'unsafe-inline'`，工作台严格 |
| 小程序码 | **待补**：`web/landing/assets/miniprogram-qrcode.png`（落地页引用）。缺图时弹窗显示兜底文案 |
| 小程序码生成 | 必须 AppSecret 或 mp 公众平台「工具→小程序码」下载。CloudBase 代理走不通（环境未绑微信凭据） |

### 三个容易再踩的坑

1. **云开发网关会剥掉服务路径** → 服务路径不能叫 `/api`（云函数路由表是 `/api/xxx`），必须叫 `/dryeye`。
2. **bind mount 不能 mv 目录** → 静态目录改名会让容器指向旧 inode，站点 500；只能原地覆盖。
3. **live 模式必须落盘 token** → `api.js` 里 `persistSession` 缺失 = 登录死循环；`deploy.sh check` 已加回归守卫。
4. **nginx 配置必须「单文件」挂载** → 主站 `default.conf` 是 `COPY` 进镜像的（`Dockerfile.frontend`），挂整个 `./nginx` 目录会把它遮蔽 → 主站 500。正确写法 `./nginx/nodryeye.conf:/etc/nginx/conf.d/nodryeye.conf:ro`。
5. **证书签发方式看 `renewal/*.conf` 的 `authenticator`** → 本机是 `dns-aliyun`（DNS-01），任务书里写的 webroot/nginx/standalone 全都不适用；DNS-01 还能顺带签多域名且不占 80 端口。
6. **CSP 按路径分档** → 单文件内联页面（Trae 导出）必须放开 `'unsafe-inline'`；工作台渲染患者数据要保持严格。用 `map $uri` 分档，别一刀切。
7. **CSS/JS 别长缓存（无 cache busting 时）** → `expires 1h` 会让部署后 1 小时内浏览器跑旧 JS，表现为「登录后跳错页」，而 curl 验服务端全绿。改 `expires -1`。
8. **单文件页里的 `<script>` 必须在弹窗 DOM 之后** → 把弹窗 HTML 放在 `<script>` 后面，脚本执行时 `getElementById` 返回 null，点了没反应且**没有任何报错**（最难查的一类）。DOM 顺序要么排对，要么用 `DOMContentLoaded` 兜底。
