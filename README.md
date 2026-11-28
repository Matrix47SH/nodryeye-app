# 不干眼星球 · dryeye-app

干眼护理小程序「不干眼星球」的完整代码库：**患者端小程序** + **云函数后端** +
**官网落地页** + **专业人士工作台**（原「医生端工作台」）。

| 组成 | 位置 | 线上地址 |
|---|---|---|
| 患者端小程序 | `src/` | 微信搜索「不干眼星球」 |
| 云函数后端 | `cloud/functions/` | 腾讯云开发 `cloud1-d0gvqdxr91c6cf63c` |
| 官网落地页 | `web/landing/`（部署副本）<br>源：`Trae-CN/temp_20261123_01/dryeye-planet-site/` | <https://nodryeye.zocular.cn> |
| 专业人士工作台 | `web/app.html` + `web/login.html` | <https://nodryeye.zocular.cn/login.html> |

> **官网落地页有两个副本**：Trae 项目的 `public/` 是**设计源**，
> `web/landing/` 是**发布用副本**（改文案回 Trae 改完，重新同步 + 重新部署）。

---

## 目录结构

```
dryeye-app/
├── src/                 # 患者端小程序源码（Taro / Vue3）
├── config/index.ts      # 小程序全局配置
├── cloud/functions/     # 云函数
│   ├── api/             #   统一入口（医生端/专业人士工作台 API）
│   ├── doctor/          #   医生端统一入口
│   ├── patient/         #   患者端统一入口
│   ├── ops/             #   临时运维入口
│   ├── agent/           #   AI 客服
│   ├── generateWeekly/  #   每周周报
│   ├── settleDayStatus/ #   每日结算
│   └── _shared/         #   共享层（scripts/sync-shared.js 同步到各函数）
├── scripts/             # 联调 / 回归 / 运维脚本
├── web/                 # 网页端（部署根）
│   ├── landing/         #   官网落地页（Trae 导出的发布副本）
│   ├── app.html         #   专业人士工作台 · 外壳（哈希路由 #/dashboard）
│   ├── login.html       #   专业人士工作台 · 登录
│   ├── css/ js/ lib/    #   工作台前端资源
│   └── deploy/          #   部署脚本与 nginx 配置模板
├── preview/             # 小程序页面预览图
├── .screenshots/        # UI 截图
└── project.config.json  # 微信开发者工具项目配置
```

---

## 网页端部署（nodryeye.zocular.cn）

服务器 `120.26.138.254`（阿里云 ECS，Ubuntu 26.04）。

**架构**：nginx 跑在 Docker 容器 `zocular-frontend` 里（宿主没有 nginx 二进制），
配置与静态文件都是 bind mount 进容器的。

```bash
cd web
bash deploy/deploy.sh deploy        # 打包 → 校验 → 上传 → nginx -t → reload → 冒烟
bash deploy/deploy.sh pack          # 仅本地打包
bash deploy/deploy.sh check         # 仅校验（含落地页内容 / 命名 / 跳转断言）
```

`deploy.sh` 会自动完成：

- 校验发布包（静态引用完整性、**无密钥字面量**、落地页标题/canonical/首屏文案、
  「专业人士工作台」命名与登录后跳转目标）
- 静态文件**原地覆盖**上传到 `/opt/zocular/nodryeye/dist`
- nginx 配置上传到 `/opt/zocular/nginx/nodryeye.conf`
- 用 `docker-compose.override.yml` 声明挂载并重建 frontend 容器
- `nginx -t` → reload → 健康检查 + API 反代冒烟

### 站点 URL 对照

| URL | 内容 |
|---|---|
| `/` · `/index.html` | 官网落地页 |
| `/login.html` | 专业人士工作台 · 登录 |
| `/app.html` | 专业人士工作台 · 主界面（登录后跳转目标） |
| `/api/*` | 反代 → 云函数 `api`（服务路径 `/dryeye`） |

### 踩坑备忘

1. **nginx 配置必须单文件挂载** —— 主站 `default.conf` 是 `COPY` 进镜像的
   （`Dockerfile.frontend`），挂整个 `conf.d` 目录会把它遮蔽 → **主站 500**。
2. **云开发网关会剥掉服务路径** → HTTP 访问服务路径必须叫 `/dryeye`，
   不能叫 `/api`（剥掉后云函数收到的路径会匹配不上路由表）。
3. **CSS/JS 不能长缓存**（无内容哈希做 cache busting）→ `expires -1`，
   否则部署后最长 1 小时浏览器跑旧 JS，表现为「登录后跳错页」，而 curl 全绿。
4. **静态目录不能 `mv`** —— 是 bind mount，改名会让容器指向旧 inode → 站点 500。
5. **证书**：`certbot --authenticator dns-aliyun`（DNS-01，不占 80 端口），
   一张三域名合并证书（cert-name `zocular.cn`，SAN = zocular.cn + www + nodryeye），
   主体与主站共用，路径 `/etc/letsencrypt/live/zocular.cn/`。

---

## 密钥管理

云函数的密钥**不进版本库**，由 `cloud/functions/*/secret.json` 提供：

```json
{ "TOKEN_SECRET": "<随机长字符串>" }
```

`ops` 函数额外需要 `OPS_KEY`。部署前请确认目标环境已写入这些文件
（`.gitignore` 已排除）。**不要**把密钥提交进仓库或贴进聊天记录。

---

## 开发

```bash
npm install
npm run dev:weapp      # 微信开发者工具调试
npm run build:weapp    # 构建到 dist/
node scripts/run-regression.js    # 全量回归
node scripts/test-web-live.js     # 网页端 live 模式联调
```

## 关联仓库

- 主站 `zocular.cn`（www.zocular.cn）：`git@github.com:Matrix47SH/zocular-cn.git`
  —— 同一台 ECS、同一套 nginx 与证书，但**是独立仓库**。
