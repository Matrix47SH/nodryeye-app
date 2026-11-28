# 任务：在 120.26.138.254 上部署「不干眼星球 · 医生端工作台」

> 这份文件是给 Codex（或任何有 shell 权限的 agent）执行的任务书。
> 目标域名：`nodryeye.zocular.cn`

---

## 背景（一句话）

干眼护理小程序「不干眼星球」的医生端网页（纯静态 HTML/JS，无构建链）需要挂到 `nodryeye.zocular.cn`。
DNS 已配好（A 记录 → 120.26.138.254），服务器是自有 nginx，**已有的 `zocular.cn` / `www.zocular.cn` 品牌站不能受影响**。

---

## 当前状态（已实测确认，勿重复怀疑）

| 项 | 状态 |
|---|---|
| DNS `nodryeye.zocular.cn` | ✅ 已生效 → 120.26.138.254（4 个公共 DNS 均确认） |
| 服务器 nginx | ✅ 运行中，nginx/1.27.5 |
| 现有证书 | Let's Encrypt，`CN=zocular.cn`，SAN = `www.zocular.cn` + `zocular.cn`，有效期至 2027-01-14 |
| HTTP 访问 `nodryeye.zocular.cn` | ⚠️ 301 跳 `www.zocular.cn`（说明**没有** nodryeye 的 server 块，请求落到主站默认块） |
| HTTPS 访问 | ❌ 证书不匹配（现有证书 SAN 不含 nodryeye） |
| certbot | 待探测（证书是 LE 签发的，大概率已装） |

---

## 你要做的（严格按顺序）

### Step 0 · 只读探测（先摸清现状，别急着改）

```bash
ssh root@120.26.138.254 '
echo "=== OS ==="; cat /etc/os-release | head -3
echo "=== nginx 编译参数 ==="; nginx -V 2>&1 | tr " " "\n" | grep -E "ssl|prefix|conf-path" | head -8
echo "=== nginx 配置目录 ==="; ls -la /etc/nginx/conf.d/ /etc/nginx/sites-enabled/ 2>/dev/null
echo "=== 主站配置（找 server_name 与证书路径）==="
grep -rn "server_name\|ssl_certificate " /etc/nginx/ 2>/dev/null | grep -v "^Binary"
echo "=== certbot ==="; which certbot; certbot --version 2>/dev/null
echo "=== 现有证书 ==="; ls -la /etc/letsencrypt/live/ 2>/dev/null
echo "=== certbot 续签配置 ==="; cat /etc/letsencrypt/renewal/*.conf 2>/dev/null | grep -E "authenticator|installer|webroot_path|domains" | head -20
echo "=== 证书续签定时器 ==="; systemctl list-timers 2>/dev/null | grep -i certbot; crontab -l 2>/dev/null | grep -i certbot
echo "=== 静态站点目录 ==="; ls -la /var/www/ 2>/dev/null
echo "=== 端口占用 ==="; ss -lntp 2>/dev/null | grep -E ":80|:443"
'
```

**把输出完整读一遍再动手。** 特别确认：
1. 主站配置在哪个文件（`conf.d/` 还是 `sites-enabled/`）
2. certbot 用什么验证方式（`webroot` / `standalone` / `nginx`）—— 这决定签发命令怎么写
3. 主站证书的 `renewal` 配置里有哪些域名

### Step 1 · 签发含 nodryeye 的证书

**关键决策：一次签三个域名**（`zocular.cn` + `www.zocular.cn` + `nodryeye.zocular.cn`），
而不是只签 `nodryeye`。理由：
- Let's Encrypt 对同一 IP 的证书签发有速率限制（每周 5 张），少签一张省一次额度
- 现有证书已含 `zocular.cn` + `www.zocular.cn`，签三域名的证书是**替换**而非新增，主站不中断
- 续签配置里带上所有域名，以后自动续期不会再漏

按 Step 0 探测到的 certbot 验证方式选一条：

```bash
# 方式 A：certbot 用 nginx 插件（Step 0 探测到 installer=nginx 时用这个）
certbot certonly --nginx \
  -d zocular.cn -d www.zocular.cn -d nodryeye.zocular.cn \
  --agree-tos -m <证书联系邮箱> --non-interactive

# 方式 B：certbot 用 webroot（Step 0 探测到 installer=webroot 时用这个）
mkdir -p /var/www/html/.well-known/acme-challenge
certbot certonly --webroot -w /var/www/html \
  -d zocular.cn -d www.zocular.cn -d nodryeye.zocular.cn \
  --agree-tos -m <证书联系邮箱> --non-interactive

# 方式 C：standalone（会占 80 端口，需先停 nginx；签完再起）
systemctl stop nginx
certbot certonly --standalone \
  -d zocular.cn -d www.zocular.cn -d nodryeye.zocular.cn \
  --agree-tos -m <证书联系邮箱> --non-interactive
systemctl start nginx
```

> **注意**：如果方式 A/B 因为主站的 webroot 路径或 nginx 配置报错，**不要反复重试**——改用方式 C。
> 签发成功后确认：
> ```bash
> openssl x509 -in /etc/letsencrypt/live/nodryeye.zocular.cn/fullchain.pem -noout -text | grep -A2 "Subject Alternative Name"
> ```
> 必须看到三个域名都在。

**如果 Step 0 发现 certbot 的 renewal 配置里已有域名列表**，签发后检查续签配置是否也带上了三个域名：
```bash
grep -E "domains|authenticator" /etc/letsencrypt/renewal/*.conf
```

### Step 2 · 部署静态文件

打包包在本地，需要传到服务器。两种方式：

**方式 1（推荐，你本地有仓库）**：
```bash
cd /Users/yinyuexiaozhuli/Documents/TRAEWORK/6ac21ea7d62f5fed9394f36d/dryeye-app/web
bash deploy/deploy.sh deploy 120.26.138.254 root
```
脚本会自动：打包 → 校验 → 原子上传（先传 `.new` 再切换，出错可回滚 `.old`）→ 上传 nginx 配置 → `nginx -t` → reload → 健康检查。

**方式 2（你在服务器上直接操作）**：
```bash
# 本地打包
cd /Users/yinyuexiaozhuli/Documents/TRAEWORK/6ac21ea7d62f5fed9394f36d/dryeye-app/web
bash deploy/deploy.sh pack
# 传输
scp .deploy/nodryeye-web.tar.gz root@120.26.138.254:/tmp/
# 服务器上解包
ssh root@120.26.138.254 '
  mkdir -p /var/www/nodryeye.new
  tar -xzf /tmp/nodryeye-web.tar.gz -C /var/www/nodryeye.new
  rm -rf /var/www/nodryeye.old
  [ -d /var/www/nodryeye ] && mv /var/www/nodryeye /var/www/nodryeye.old
  mv /var/www/nodryeye.new /var/www/nodryeye
  rm -rf /var/www/nodryeye.old
'
```

### Step 3 · 配置 nginx

**新增独立文件 `nodryeye.conf`，不要改任何现有配置文件。**

模板在：`/Users/yinyuexiaozhuli/Documents/TRAEWORK/6ac21ea7d62f5fed9394f36d/dryeye-app/web/deploy/nginx.conf.template`

传到服务器前必须改两处：
1. `ssl_certificate` / `ssl_certificate_key` → 指向 Step 1 实际签发的路径
2. `proxy_pass https://...` → 替换为云开发「HTTP 网关」的分配域名（见下方「阻塞项」）

```bash
scp /Users/.../web/deploy/nginx.conf.template root@120.26.138.254:/etc/nginx/conf.d/nodryeye.conf
# 或用 heredoc 直接写
ssh root@120.26.138.254 'cat > /etc/nginx/conf.d/nodryeye.conf' < nginx.conf.template

ssh root@120.26.138.254 '
  nginx -t && nginx -s reload && echo "nginx 已重载"
'
```

**如果 `nginx -t` 报错**：看报错行号，对照模板检查。常见原因是 `proxy_pass` 那行域名没替换。
**不要为了让它通过而删掉 `location /api/` 块**——那会让接口全部失效。

### Step 4 · 验证

```bash
# 1. HTTP 跳转（应 301 到 https）
curl -sI http://nodryeye.zocular.cn/ | head -3

# 2. HTTPS 首页（应 200，无证书错误）
curl -sI https://nodryeye.zocular.cn/ | head -3

# 3. 健康检查（应返回 ok）
curl -s https://nodryeye.zocular.cn/healthz

# 4. 静态资源
curl -s -o /dev/null -w "%{http_code}\n" https://nodryeye.zocular.cn/login.html
curl -s -o /dev/null -w "%{http_code}\n" https://nodryeye.zocular.cn/lib/api.js

# 5. API 反代（无 token 应 401）
curl -s -o /dev/null -w "%{http_code}\n" https://nodryeye.zocular.cn/api/me

# 6. 登录接口（用真实测试账号，应返回 token）
curl -s -X POST https://nodryeye.zocular.cn/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"phone":"<手机号>","password":"<密码>"}'

# 7. 主站未受影响
curl -sI https://www.zocular.cn/ | head -3
```

**第 7 项必须验证** —— 签发新证书会影响主站，务必确认 `www.zocular.cn` 仍正常。

---

## 阻塞项：云开发 HTTP 网关

`/api/*` 的反代上游是**云开发「HTTP 网关」**分配的域名。这个域名不在仓库里，必须先在控制台开通：

1. 云开发控制台 → 环境 `cloud1-d0gvqdxr91c6cf63c` → 左侧「HTTP 网关」→ 开通
2. 同页 → 路径路由：`/api/*` → 云函数 `api`，**开启「路径透传」**
3. 记下分配的域名，形如
   `https://cloud1-d0gvqdxr91c6cf63c.<随机>.ap-shanghai.app.tcloudbasegateway.com`

**如果暂时拿不到这个域名**：
- Step 1-3 照做（证书、静态文件、nginx 配置），把 `proxy_pass` 那行先留成占位符
- 第 5 项 API 验证会失败（502 或连接错误），这是预期的
- 等拿到域名后，只改 `proxy_pass` 一行 + `nginx -s reload` 即可

---

## 安全边界（务必遵守）

1. **只新增 `nodryeye.conf`，不改任何现有 nginx 配置文件** —— 主站是已上线的品牌站
2. **不改主站的 DNS 记录**
3. **不在服务器上留下明文密钥**（api 的 TOKEN_SECRET 在云函数侧，网页端不需要）
4. **每一步改完立刻 `nginx -t`**，失败就回滚不继续
5. **不要 `rm -rf` 不确定的路径** —— 部署脚本里的 `.old` / `.new` 是为了回滚
6. 若任何命令报错，**停下来报告**，不要连续重试同一个命令

---

## 交付说明

完成后请报告：

1. Step 0 探测的关键结论（certbot 验证方式、主站配置文件位置、现有续配配置）
2. 证书签发结果（SAN 里有哪些域名、有效期、续签配置是否含三域名）
3. nginx 配置最终路径与内容要点
4. Step 4 的 7 项验证**逐项的实际输出**（不要只说"通过"）
5. 主站 `www.zocular.cn` 是否仍正常
6. 遇到的任何阻塞与处理方式

---

## 相关文件

| 文件 | 位置 |
|---|---|
| nginx 模板 | `web/deploy/nginx.conf.template` |
| 部署脚本 | `web/deploy/deploy.sh` |
| 完整部署指南 | `web/deploy/README.md` |
| 网页源码 | `web/`（index.html / login.html / css / js / lib） |
| api 云函数 | `cloud/functions/api/index.js` |
