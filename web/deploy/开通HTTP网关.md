# 云开发「HTTP 网关」开通步骤

> 这是部署 `nodryeye.zocular.cn` 的**唯一阻塞项**。
> 拿到第 ③ 步的域名后，Codex 只需改 nginx 配置里的一行 + reload。

---

## 操作路径

云开发控制台 → 环境 `cloud1-d0gvqdxr91c6cf63c` → 左侧 **「HTTP 网关」**

（也可以从控制台首页左侧栏直接找，图标像「HTTP 网关」）

---

## 三步

### ① 开通 HTTP 访问服务

在 HTTP 网关页面点「开通」。

**注意**：当前环境是**微信体验版**套餐，体验版默认不带 HTTP 访问服务。
如果点「开通」时提示需要升级套餐 → 这就是之前说的套餐门槛。

开通成功后，页面会分配一个**专属访问域名**，形如：

```
https://cloud1-d0gvqdxr91c6cf63c.xxxxx.ap-shanghai.app.tcloudbasegateway.com
```

（`xxxxx` 是随机串，地域段可能是 `ap-shanghai` / `ap-guangzhou` 等）

**把这个完整域名记下来**（含 `https://`）。

---

### ② 配路径路由

在 HTTP 网关页面找到「路径路由」/「路由规则」，添加一条：

| 字段 | 值 |
|---|---|
| 路径 | `/api/*` |
| 目标类型 | 云函数 |
| 云函数名 | `api` |
| **路径透传** | **开启**（关键！） |

**「路径透传」必须开启** —— 不开启的话云函数收到的路径会丢掉 `/api` 前缀，
`api` 云函数的路由匹配就找不到 `/api/auth/login` 这类路径。

---

### ③ 验证

配好后，在本地或服务器上测：

```bash
# 无 token 应返回 401（说明请求已到达云函数）
curl -s -o /dev/null -w "%{http_code}\n" \
  https://cloud1-d0gvqdxr91c6cf63c.xxxxx.ap-shanghai.app.tcloudbasegateway.com/api/me

# 登录接口（用真实医生账号）
curl -s -X POST \
  https://cloud1-d0gvqdxr91c6cf63c.xxxxx.ap-shanghai.app.tcloudbasegateway.com/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"phone":"<手机号>","password":"<密码>"}'
```

**预期**：第一个返回 `401`，第二个返回 `{"ok":true,"data":{"token":"..."}}`。

如果返回 404 → 路径透传没开，或路由规则路径写错（要写 `/api/*` 不是 `/*`）。

---

## 拿到域名后交给 Codex

把域名填进 nginx 配置的 `proxy_pass`：

```
proxy_pass https://cloud1-d0gvqdxr91c6cf63c.xxxxx.ap-shanghai.app.tcloudbasegateway.com;
```

然后：

```bash
ssh root@120.26.138.254 'nginx -t && nginx -s reload'
```

再跑一次 `CODEX-TASK.md` 里的 Step 4 验证清单。

---

## 关于套餐（如果卡在这）

| 项 | 说明 |
|---|---|
| 现状 | 微信体验版，有效期至 2027-04-04 |
| 体验版限制 | 不含 HTTP 访问服务、不支持自定义域名绑定、资源点抵扣不可用 |
| 需要的套餐 | 支持 HTTP 访问服务 + 资源点计费 |
| 费用 | 按用量付费；医生端低频使用，成本很低 |

**如果不想现在升级套餐**：还有一条路——用腾讯云 CLI (`tcb`) 直接调用云函数，
但网页端是浏览器直连，没有 SDK 凭证，**这条路走不通**。所以 HTTP 网关是必需的。
