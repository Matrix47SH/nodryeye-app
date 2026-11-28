# 专业人士工作台 · 部署指南

域名：`nodryeye.zocular.cn`　　服务器：`120.26.138.254`（自有）

> **状态**：🟢 已上线（2026-11-27）。本文件是**已生效**配置的操作手册，不是待办清单。

---

## 站点结构（2026-11-27 18:55 起）

`nodryeye.zocular.cn` 现在是**两站合一**：

| URL | 内容 | 来源 |
|---|---|---|
| `/` · `/index.html` | **官网落地页**（单页，Trae 设计导出） | `web/landing/`（Trae 导出的部署副本） |
| `/login.html` | 专业人士工作台 · 登录 | `web/login.html` |
| `/app.html` | 专业人士工作台 · 主界面 | `web/app.html` |
| `/api/*` | 反代 → 云函数 `api` | nginx `location /api/` |

> ⚠️ **`/index.html` 现在是官网落地页，不再是工作台外壳。**
> 工作台外壳改名为 `app.html`，`js/login.js` 登录后跳 `/app.html`。
> 改工作台入口路径时，**必须同步改 `js/login.js` 的 3 处 `location.href`**，
> 否则登录后会被甩到官网上（看起来像「登录坏了」）。

## 架构

```
浏览器
  │  https://nodryeye.zocular.cn
  ▼
nginx（容器 zocular-frontend，宿主 120.26.138.254:80/443）
  ├─ /            → /usr/share/nginx/nodryeye（= 宿主 /opt/zocular/nodryeye/dist）
  │                 └─ index.html = 官网落地页
  ├─ /app.html    → 工作台外壳（哈希路由 #/dashboard）
  └─ /api/*       → proxy_pass → 云开发 HTTP 访问服务 → api 云函数
                                              │
                                              └─ 云数据库（patient_profile /
                                                 message_thread / care_plan …）
```

**为什么走自建服务器反代，而不是云开发静态托管**：

| | 自建反代（选定） | 云开发静态托管 |
|---|---|---|
| 套餐要求 | 无（个人版即可） | **必须升级付费套餐** |
| 备案主体 | 沿用 `zocular.cn` 现有备案 | 需环境主体与域名主体一致 |
| 生效时间 | DNS 加完即用 | 等套餐升级 + 备案校验 |
| 运维成本 | 自己管 nginx | 全托管 |

**服务器上的 nginx 是 Docker 容器**（`zocular-frontend`，镜像 nginx:1.27-alpine），
宿主上**没有** nginx 二进制。相关文件都是 bind mount 进容器的：

| 宿主路径 | 容器路径 | 内容 |
|---|---|---|
| `/opt/zocular/nodryeye/dist` | `/usr/share/nginx/nodryeye` | 静态文件 |
| `/opt/zocular/nginx/nodryeye.conf` | `/etc/nginx/conf.d/nodryeye.conf` | 本域名的 server 块 |
| `/etc/letsencrypt` | `/etc/nginx/ssl` | Let's Encrypt 证书 |
| `/opt/zocular/docker-compose.override.yml` | （compose 叠加，不进容器） | 上述两个挂载的声明 |

> 主站的 `default.conf` **在镜像里**（`COPY nginx.conf /etc/nginx/conf.d/default.conf`），
> 不在宿主上。要改主站配置必须 rebuild 镜像，别动宿主 `/opt/zocular/nginx/`。

---

## 云开发侧（已配置好，改前先确认）

| 项 | 值 |
|---|---|
| 环境 ID | `cloud1-d0gvqdxr91c6cf63c` |
| HTTP 访问服务域名 | `cloud1-d0gvqdxr91c6cf63c-1500434417.ap-shanghai.app.tcloudbase.com` |
| **服务路径** | **`/dryeye`** ← 关键，见下 |
| 绑定云函数 | `api` |
| 路径规则 | 全部（`/dryeye/*` → api） |

### ⚠️ 为什么服务路径必须是 `/dryeye` 而不是 `/api`

云开发 HTTP 访问服务**会剥掉自己绑定的服务路径**，再把剩余路径交给云函数。

- `api` 云函数的路由表写的是 `/api/auth/login`、`/api/me` …
- 若服务路径叫 `/api`：请求 `/api/me` → 网关剥掉 `/api` → 云函数收到 `/me` → **匹配不上任何路由（404）**
- 所以服务路径改叫 `/dryeye`：请求 `/dryeye/api/me` → 网关剥掉 `/dryeye` → 云函数收到 `/api/me` ✅

nginx 侧对应地把 `/api/` 反代到 `/dryeye/api/`：

```nginx
location /api/ {
    proxy_pass https://cloud1-d0gvqdxr91c6cf63c-1500434417.ap-shanghai.app.tcloudbase.com/dryeye/api/;
}
```

浏览器看到的地址始终是同源的 `/api/xxx`，不触发跨域。

查看/变更服务：

```bash
tcb login                                    # 需要腾讯云账号
tcb service list  -e cloud1-d0gvqdxr91c6cf63c
tcb service delete -e cloud1-d0gvqdxr91c6cf63c -p /dryeye
tcb service create -e cloud1-d0gvqdxr91c6cf63c -p /dryeye -f api
```

---

## DNS

阿里云万网（`dns23.hichina.com`）已有记录：

| 记录类型 | 主机记录 | 记录值 | TTL |
|---|---|---|---|
| A | `nodryeye` | `120.26.138.254` | 600 |

验证：`dig +short nodryeye.zocular.cn` → `120.26.138.254`

---

## 服务器侧（已配置好）

### ① SSL 证书（一张三域名合并证书）

与主站共用同一套阿里云 DNS 凭据，**走 DNS-01，不占用 80 端口**：

```bash
certbot certonly --cert-name zocular.cn --expand \
  --authenticator dns-aliyun \
  --dns-aliyun-credentials /etc/letsencrypt/aliyun.ini \
  -d zocular.cn -d www.zocular.cn -d nodryeye.zocular.cn \
  --agree-tos --non-interactive --register-unsafely-without-email
```

| 项 | 值 |
|---|---|
| cert-name | `zocular.cn`（**合并**主站证书，不是新增一张） |
| SAN | `zocular.cn` + `www.zocular.cn` + `nodryeye.zocular.cn` |
| 落盘路径（宿主） | `/etc/letsencrypt/live/zocular.cn/fullchain.pem` |
| 落盘路径（容器） | `/etc/nginx/ssl/live/zocular.cn/fullchain.pem` |
| 有效期 | 2027-02-25（certbot.timer 自动续期，`renewal-hooks/deploy/reload-nginx.sh` 自动 reload） |

**为什么合并成一张**：

1. Let's Encrypt 对同一注册域每周只有 5 张额度 —— 主站 + 子域各签一张会白占额度。
2. 续签配置带上全部域名，以后自动续期不会再漏（`certbot certificates` 可查 `Domains:` 三个都在）。
3. 主站 `default.conf` 里 `ssl_certificate` 路径**一个字都不用改** —— 它本来就指向
   `/etc/nginx/ssl/live/zocular.cn/fullchain.pem`，新证书依然含 `zocular.cn` + `www.zocular.cn`。
   → **主站 nginx 配置零改动，切换无中断**（DNS-01 全程不碰 80 端口）。

> ⚠️ 反过来也要知道：现在两个站点共用同一张证书，这张证书出问题时两个站点一起挂。
> 续期失败是可观测的（`certbot.timer` 会写日志），定期看一眼即可。

### ② 静态文件 + nginx 配置

```bash
cd <repo>/web
bash deploy/deploy.sh deploy
```

脚本会：打包 → 校验 → 上传静态文件（原地覆盖）→ 上传 nginx 配置 → 写 compose 叠加文件
→ 重建 frontend 容器 → `nginx -t` → 重载 → 冒烟。

> ⚠️ **静态目录必须原地覆盖，不能 `mv` 目录**。
> `/opt/zocular/nodryeye/dist` 是 bind mount 进容器的，宿主上把目录改名后，
> 容器仍指向旧 inode → 容器内目录变空 → 站点 500。
> 要回滚就换回旧文件内容，不要 mv 目录。

### ③ compose 挂载（`docker-compose.override.yml`）

挂载不写进主 `docker-compose.yml`，而是新增一个 compose **叠加文件**
`/opt/zocular/docker-compose.override.yml`（compose 自动合并，主文件零改动）：

```yaml
services:
  frontend:
    volumes:
      - ./nodryeye/dist:/usr/share/nginx/nodryeye:ro
      - ./nginx/nodryeye.conf:/etc/nginx/conf.d/nodryeye.conf:ro
```

> ⚠️ **必须挂「单文件」而不是整个 `./nginx` 目录**。
> 主站的 `default.conf` 是 `COPY` 进镜像的（`Dockerfile.frontend`），
> 整个 `conf.d` 目录被遮蔽 → 主站没有 server 块 → **主站 500**。
> 这正是 2026-11-27 12:13 那次部署「改完 compose 又被回滚」的原因。
>
> ⚠️ 用了叠加文件，就必须用 `docker compose up`（不带 `-f`）。
> 显式 `docker compose -f docker-compose.yml up` 会跳过叠加文件 → 挂载丢失 → 子域名失能。

---

## 验证清单

```bash
# 1. DNS
dig +short nodryeye.zocular.cn                    # → 120.26.138.254

# 2. HTTPS
curl -sI https://nodryeye.zocular.cn/ | head -3    # → HTTP/2 200

# 3. 健康检查
curl -s https://nodryeye.zocular.cn/healthz        # → ok

# 4. HTTP → HTTPS 跳转
curl -sI http://nodryeye.zocular.cn/ | head -3     # → 301 https://...

# 5. API 反代（无 token 应 401，且返回的是云函数的 JSON）
curl -s https://nodryeye.zocular.cn/api/me         # → {"ok":false,"message":"未登录或登录已过期"}

# 6. 真登录
curl -s -X POST https://nodryeye.zocular.cn/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"phone":"13900000001","password":"DryEye@2026"}'
# → {"ok":true,"data":{"token":"..."}}

# 7. 主站没被打坏
curl -s -o /dev/null -w "%{http_code}\n" https://www.zocular.cn/   # → 200
```

浏览器：<https://nodryeye.zocular.cn> → 登录页 → 「数据源：live」→ 登录后进入工作台。

---

## 故障排查

| 现象 | 排查方向 |
|---|---|
| DNS 解析失败 | 万网记录主机记录只写 `nodryeye` |
| 502 Bad Gateway | 上游域名或服务路径写错；HTTP 访问服务是否还开着 |
| API 404「接口不存在」 | 云函数收到的 path 和路由表对不上 → 查服务路径是不是被剥错了 |
| 站点 500、容器内目录空 | 静态目录被 mv 过 → 原地覆盖 + `docker compose up -d frontend --force-recreate` |
| 登录成功但立刻被弹回登录页 | live 模式没把 token 写进 localStorage → `api.js` 缺 `persistSession` |
| 401 未登录 | 正常行为（未带 token） |
| 登录页显示「数据源：mock」 | 浏览器缓存了 `localStorage['dryeye_api_mode']='mock'`，清除后刷新 |

---

## 文件位置

| 文件 | 作用 |
|---|---|
| `web/deploy/nginx.conf.template` | nginx 配置模板（`\|UPSTREAM_HOST\|` 是唯一占位符） |
| `web/deploy/deploy.sh` | 部署脚本（pack / check / deploy） |
| `web/lib/api.js` | API 层；`persistSession` 负责在 live 模式落盘登录态 |
| `web/lib/mock.js` | 本地 mock 数据源 |
| `cloud/functions/api/index.js` | api 云函数（HTTP 适配 + CORS + 限频） |
| `scripts/test-web-live.js` | live 模式联调验证（21 项） |


---

## 两个容易再踩的坑（2026-11-27 18:55 新增）

### ① CSP 必须按路径分档

官网落地页是 Trae 导出的**单文件** HTML：`<style>` / `style=` / `<script>` **全部内联**。
严格 CSP（`style-src 'self'; script-src 'self'`）会把它们**全部拦掉** ——
实测首屏直接报 **77 条 CSP 错误**，滚动进场动效、卡片交互全部失效。

但工作台（`/app.html` `/login.html`）是零内联的外部文件，而且会渲染患者数据，**不该放宽**。

所以 nginx 里用 `map` 按 `$uri` 分两档（`map` 在 http 上下文，`conf.d` 正好被 include 进去）：

```nginx
map $uri $nodryeye_csp {
    default       "... style-src 'self'; script-src 'self'; ...";
    "/"           "... style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; ...";
    "/index.html" "... 同上 ...";
}
# server 里
add_header Content-Security-Policy $nodryeye_csp always;
```

> ⚠️ nginx 的 `add_header` 是**整组继承**：location 里只要出现一条 `add_header`，
> server 级的所有头就都不继承了。所以改 CSP 时两条路径都要写全。

### ② CSS/JS 不能长缓存（没有 cache busting）

这套文件是直接改源码、脚本发布的，**没有内容哈希做 cache busting**。
原来 `expires 1h` 导致：部署后最长 1 小时内浏览器仍在跑**旧版 JS**。
实测就中招了 —— 改名后 `js/login.js` 已改成跳 `/app.html`，
浏览器却还在跑缓存里的旧版跳 `/index.html`，登录后被甩到官网，
**而服务端 curl 验出来全是正确的**。

改成 `expires -1`（`Cache-Control: no-cache` + ETag → 每次条件请求，没变回 304）：

```nginx
location ~* \.(?:css|js)$ {
    expires -1;      # 每次回源校验 → 部署即生效
    try_files $uri =404;
}
```

图片/SVG/字体不受影响，仍走 `expires 7d`（内容不变，且体积大）。

> **教训**：`curl` 验的是**服务器**返回的内容，浏览器验的是**它缓存的那份**。
> 改前端逻辑后一定要在真浏览器里点一遍，否则会以「功能莫名失效」的形式回来找你。
