# YoYoHub Image 服务器部署手册

本文用于将 YoYoHub Image 部署到一台 Linux 服务器。生产架构由两个应用容器和一个服务器前置反向代理组成：

```text
浏览器 -> HTTPS 域名 -> 外层 Nginx -> Web 容器 Nginx -> BFF 容器 -> YoYoHub
```

- Web 容器提供前端静态资源和同源 `/bff/*` 入口。
- BFF 负责登录、Session、API Key 查询、模型白名单和模型请求转发。
- 浏览器不会收到 YoYoHub JWT、刷新令牌或完整 API Key。
- 图片、任务和对话仅保存在用户浏览器，不会上传到本服务器持久化。

## 1. 部署前准备

服务器需要满足：

- Linux x86_64 或 arm64。
- Docker Engine 和 Docker Compose v2，执行 `docker compose version` 可以正常返回。
- 一个已解析到服务器公网 IP 的域名，例如 `image.example.com`。
- 一张覆盖该域名的有效 TLS 证书，或者具备通过 Certbot 等工具申请证书的条件。
- 服务器可通过 HTTPS 访问 YoYoHub。
- 公网只开放 80、443 端口，应用的 8080 端口只监听 `127.0.0.1`。
- 建议至少 2 核 CPU、4 GB 内存和 10 GB 可用磁盘。

先验证运行环境：

```bash
docker --version
docker compose version
curl -I https://ai.yyhub.cc.cd
```

## 2. 获取代码

以下示例部署到 `/opt/yoyohub-image`：

```bash
sudo mkdir -p /opt/yoyohub-image
sudo chown "$USER":"$USER" /opt/yoyohub-image
git clone https://github.com/JerryChen001/gpt_image_playground.git /opt/yoyohub-image
cd /opt/yoyohub-image
git fetch --all --tags
git checkout <DEPLOY_REF>
```

将 `<DEPLOY_REF>` 替换为已经审核并提交的分支、Tag 或 Commit。生产环境建议使用 Tag 或完整 Commit SHA，不要直接部署尚未提交的工作区。

## 3. 创建生产配置

复制配置模板并限制文件权限：

```bash
cd /opt/yoyohub-image
umask 077
cp .env.example .env
chmod 600 .env
```

编辑 `.env`。下面是一份完整的生产示例，必须将域名和 YoYoHub 地址改成实际值：

```dotenv
WEB_BIND_ADDRESS=127.0.0.1
WEB_PORT=8080
APP_ORIGIN=https://image.example.com
TRUST_PROXY_HOPS=1

YYHUB_BASE_URL=https://ai.yyhub.cc.cd
YYHUB_PUBLIC_URL=https://ai.yyhub.cc.cd
YYHUB_REGISTER_PATH=/register
YYHUB_FORGOT_PASSWORD_PATH=/forgot-password
YYHUB_RECHARGE_PATH=/user/billing

LOG_LEVEL=info

MAX_INPUT_IMAGES=3
MAX_OUTPUT_IMAGES_PER_REQUEST=3
MAX_IMAGE_FILE_SIZE_MB=50
MAX_AGENT_BATCH_ITEMS=4
MAX_AGENT_IMAGE_CALLS_PER_TURN=6
MAX_AGENT_BATCH_CONCURRENCY=2
MAX_AGENT_IMAGE_PROMPT_LENGTH=8000
MAX_CONCURRENT_MODEL_REQUESTS=2
MAX_MODEL_REQUESTS_PER_MINUTE=20

MAX_LOGIN_ATTEMPTS_PER_ACCOUNT=5
MAX_LOGIN_ATTEMPTS_PER_IP=20
LOGIN_ATTEMPT_WINDOW_SECONDS=900
MAX_SESSIONS_TOTAL=500
MAX_SESSIONS_PER_USER=3
MAX_2FA_CHALLENGES_TOTAL=100
MAX_2FA_CHALLENGES_PER_IP=3
MAX_2FA_ATTEMPTS_PER_CHALLENGE=5

DEFAULT_IMAGE_MODEL=gpt-image-2
DEFAULT_AGENT_MODEL=gpt-5.6-sol
IMAGE_MODEL_PREFIXES=gpt-image-
AGENT_MODEL_PREFIXES=gpt-5
```

关键规则：

- `APP_ORIGIN` 必须与浏览器地址完全一致，包括协议、域名和非标准端口；不能带路径或末尾 `/`。
- HTTPS 部署时 `APP_ORIGIN` 必须以 `https://` 开头，否则 Session Cookie 和同源检查会异常。
- `YYHUB_BASE_URL` 是 BFF 使用的上游 API 根地址，不要附加 `/api/v1` 或 `/v1`。
- `YYHUB_PUBLIC_URL` 是注册、找回密码和充值按钮跳转的公开网站地址。
- `TRUST_PROXY_HOPS` 保持 `1`。BFF 只信任直接连接它的 Web 容器这一跳。
- 多个模型前缀使用英文逗号分隔，例如 `gpt-image-,imagen-`。
- `MAX_AGENT_BATCH_CONCURRENCY` 不能大于 `MAX_CONCURRENT_MODEL_REQUESTS`。
- `MAX_SESSIONS_PER_USER` 不能大于 `MAX_SESSIONS_TOTAL`。
- `MAX_2FA_CHALLENGES_PER_IP` 不能大于 `MAX_2FA_CHALLENGES_TOTAL`。

启动前检查 Compose 展开结果：

```bash
docker compose config
```

重点确认输出中 `APP_ORIGIN`、`YYHUB_BASE_URL` 和端口符合预期。不要把包含环境配置的完整输出发布到公共工单。

## 4. 资源与上传大小

默认配置允许 3 张参考图和 1 张蒙版，每张最多 50 MB。Responses API 使用 base64 JSON，单个请求体理论上接近：

```text
(3 张参考图 + 1 张蒙版) × 50 MB × 4 / 3 ≈ 267 MB
```

默认并发为 2，因此仅请求正文就可能同时占用 534 MB 以上内存，实际还需要 Node.js、Nginx、前端构建和上游响应空间。建议：

- 4 GB 及以上内存：可以先使用默认值，再根据监控调整。
- 2 GB 内存：建议 `MAX_IMAGE_FILE_SIZE_MB=20`、`MAX_CONCURRENT_MODEL_REQUESTS=1`、`MAX_AGENT_BATCH_CONCURRENCY=1`。
- 如果前面有 CDN、WAF 或云负载均衡，请同时检查它们的请求体上限。
- 如果外层链路只允许约 100 MB，请把单图上限降到 18 MB 或更低。

BFF 会在解析大请求前完成 Origin、Session、Key 和并发检查，但已登录请求仍需要真实内存。不要仅通过调大 Nginx 上限解决内存不足。

## 5. 构建并启动容器

```bash
cd /opt/yoyohub-image
docker compose build --pull
docker compose up -d
docker compose ps
```

正常状态应为：

- `bff`：`Up ... (healthy)`。
- `web`：`Up`，端口为 `127.0.0.1:8080->80/tcp`。

检查服务器本机入口：

```bash
curl -fsS http://127.0.0.1:8080/bff/health
```

预期返回：

```json
{"status":"ok"}
```

如果 BFF 不健康：

```bash
docker compose logs --tail=200 bff
docker compose logs --tail=100 web
```

## 6. 配置外层 Nginx 和 HTTPS

Web 容器默认只监听 `127.0.0.1:8080`。服务器外层 Nginx 负责证书、HTTP 跳转 HTTPS 和可信客户端 IP 清洗。

如果还没有证书，先创建一个仅监听 80 端口、`server_name` 为正式域名的临时站点，确认域名已指向服务器，再按照服务器发行版的 Certbot/Nginx 插件说明申请证书。例如已安装相应插件时可执行：

```bash
sudo certbot certonly --nginx -d image.example.com
```

证书生成后，创建正式站点配置，例如 `/etc/nginx/conf.d/yoyohub-image.conf`：

```nginx
server {
    listen 80;
    server_name image.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name image.example.com;

    ssl_certificate /etc/letsencrypt/live/image.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/image.example.com/privkey.pem;

    client_max_body_size 275m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Host $host;

        proxy_connect_timeout 30s;
        proxy_send_timeout 650s;
        proxy_read_timeout 650s;
        proxy_buffering off;
        proxy_request_buffering off;
    }
}
```

替换域名和证书路径，然后检查并加载配置：

```bash
sudo nginx -t
sudo systemctl reload nginx
```

外层 Nginx 必须覆盖客户端传入的 `X-Real-IP` 和 `X-Forwarded-For`，不要直接使用 `$proxy_add_x_forwarded_for`。Web 容器会读取外层已经清洗的 `X-Real-IP`，再向 BFF 传递单一客户端地址。

不要将 `WEB_BIND_ADDRESS` 改成 `0.0.0.0` 后直接暴露到公网，否则攻击者可能绕过 HTTPS 入口并伪造供内层使用的客户端 IP。

## 7. Cloudflare 或其他 CDN

如果域名经过 Cloudflare，外层 Nginx 看到的 `$remote_addr` 默认是 Cloudflare 节点地址。应在服务器 Nginx 中：

1. 仅信任 Cloudflare 官方公布的 IP 段。
2. 使用 Nginx `real_ip` 模块从 `CF-Connecting-IP` 恢复真实客户端地址。
3. 保持本项目 `.env` 中 `TRUST_PROXY_HOPS=1`。
4. 检查当前套餐的上传大小限制；不足时降低 `MAX_IMAGE_FILE_SIZE_MB`，或让生图域名绕过 CDN 代理。

示意配置如下，`set_real_ip_from` 必须填写完整且及时更新的官方 IP 段：

```nginx
set_real_ip_from <CLOUDFLARE_IP_RANGE>;
real_ip_header CF-Connecting-IP;
real_ip_recursive on;
```

恢复后，前一节中的 `X-Real-IP $remote_addr` 会得到真实客户端 IP。

## 8. 上线验收

### 8.1 HTTP 检查

```bash
curl -i https://image.example.com/bff/health
curl -i https://image.example.com/bff/config
```

健康接口应为 200。配置接口应显示当前图片和 Agent 限制，但不应包含 API Key、JWT 或 YoYoHub 用户数据。

验证 OpenAI 路由在解析正文前强制 Session：

```bash
curl -i \
  -X POST \
  -H 'Origin: https://image.example.com' \
  -H 'Content-Type: application/json' \
  --data '{' \
  https://image.example.com/bff/openai/v1/responses
```

未登录时应返回 401，而不是 JSON 解析错误。省略 `Origin` 时应返回 403。

旧的通用代理能力必须不可用：

```bash
curl -o /dev/null -s -w '%{http_code}\n' \
  -X POST https://image.example.com/api-proxy/images/generations
```

预期返回 404。

### 8.2 浏览器检查

1. 打开 `https://image.example.com`，确认必须登录。
2. 使用 YoYoHub 账号登录；如果启用 2FA，完成验证码流程。
3. 选择已有 API Key。系统不会创建、修改或删除 Key。
4. 确认生图模型和 Agent 模型来自下拉列表。
5. 分别完成一次文生图、参考图生图和 Agent 请求。
6. 退出登录，确认出现“图片仅保存在当前浏览器”的提示。
7. 使用另一个账号登录，确认不会看到前一个账号的图片、任务和对话。

浏览器开发者工具的 Network 面板中：

- 模型请求应指向同源 `/bff/openai/v1/*`。
- 不应出现浏览器直接访问 YoYoHub `/api/v1/*` 或 `/v1/*`。
- 浏览器请求头不应包含完整 YoYoHub API Key。

## 9. 会话和本地数据行为

- BFF Session 只保存在容器内存中，空闲 24 小时或创建 7 天后失效。
- BFF 重启、重新构建或迁移到另一台服务器后，所有用户都需要重新登录。
- 每次登录只在恢复所选 Key 时按 ID 查询一次完整 Key，后续模型请求使用当前 Session 内存中的 Key。
- 单用户默认最多 3 个 Session；继续登录会淘汰最旧 Session。
- 图片、任务、输入图和 Agent 对话按 YoYoHub 用户 ID 保存在浏览器 IndexedDB 和 LocalStorage 中。
- 服务器没有图片或业务数据库卷，因此服务器备份不能恢复用户图片。
- 用户应使用页面中的“导出本机图片与任务”保存重要内容。

## 10. 日常运维

查看状态和日志：

```bash
cd /opt/yoyohub-image
docker compose ps
docker compose logs --tail=200 bff
docker compose logs --tail=100 web
```

仅重启服务：

```bash
docker compose restart
```

更新到经过审核的新版本：

```bash
cd /opt/yoyohub-image
git fetch --all --tags
git checkout <NEW_DEPLOY_REF>
docker compose build --pull
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:8080/bff/health
```

回滚：

```bash
git checkout <PREVIOUS_DEPLOY_REF>
docker compose up -d --build
```

升级和回滚都会替换 BFF 容器，用户需要重新登录，但浏览器中的用户图片不会因此删除。

建议备份：

- `/opt/yoyohub-image/.env`
- 外层 Nginx 站点配置
- HTTPS 证书及其自动续期配置
- 当前部署的 Commit SHA 或 Tag

## 11. 常见故障

### 登录或模型请求返回 403 `INVALID_ORIGIN`

- 检查 `.env` 的 `APP_ORIGIN` 是否与浏览器地址完全一致。
- 确认使用 HTTPS 时没有误写成 HTTP。
- 修改 `.env` 后必须执行 `docker compose up -d --force-recreate`。

### 登录后刷新又回到登录页

- 检查 BFF 是否频繁重启：`docker compose ps`。
- 检查服务器时间是否正确。
- 确认 HTTPS 和 `APP_ORIGIN` 配置一致。
- 当前 Session 可能已被该账号后续登录淘汰。

### 模型列表加载失败

- 确认所选 API Key 有效且有余额或额度。
- 确认 YoYoHub 的 `GET /v1/models` 支持该 Key。
- 检查 `IMAGE_MODEL_PREFIXES` 和 `AGENT_MODEL_PREFIXES` 是否能匹配实际模型 ID。
- 查看 BFF 日志中的上游状态码；日志不会打印完整 Authorization 和 Cookie。

### 413 请求体过大

依次检查：

1. 浏览器选择的单张图片是否超过 `MAX_IMAGE_FILE_SIZE_MB`。
2. 外层 Nginx 的 `client_max_body_size`。
3. CDN、WAF、负载均衡的上传上限。
4. YoYoHub 上游本身的请求大小限制。

修改限制后重新创建容器，不要只修改前端。

### 429 请求过于频繁

- 登录限制由 `MAX_LOGIN_ATTEMPTS_*` 和 `LOGIN_ATTEMPT_WINDOW_SECONDS` 控制。
- 模型限制由 `MAX_CONCURRENT_MODEL_REQUESTS` 和 `MAX_MODEL_REQUESTS_PER_MINUTE` 控制。
- 当前默认值有意偏严格；确认没有攻击或脚本循环后再调整。

### 502、503、504 或生成超时

- 检查 `docker compose logs --tail=200 bff`。
- 在项目目录依次执行 `YYHUB_URL="$(sed -n 's/^YYHUB_BASE_URL=//p' .env)"` 和 `curl -I "$YYHUB_URL"`，确认网络、DNS 和证书正常。
- 503 通常表示 YoYoHub 或其上游暂时不可用，可稍后重试并记录 Request ID。
- 504 通常需要检查外层 Nginx 是否保留 650 秒读写超时。

### 日志中的客户端 IP 是代理地址

- 确认外层 Nginx 覆盖了 `X-Real-IP $remote_addr`。
- 使用 Cloudflare 时先通过 `real_ip` 模块恢复 `$remote_addr`。
- 项目 `.env` 保持 `TRUST_PROXY_HOPS=1`。
- 确认 Web 容器仍只绑定 `127.0.0.1`。

## 12. 上线前安全清单

- [ ] 使用固定 Commit 或 Tag 部署。
- [ ] `.env` 未提交到 Git，权限为 600。
- [ ] `APP_ORIGIN` 是最终 HTTPS 地址。
- [ ] Web 容器只监听 `127.0.0.1`。
- [ ] BFF 端口没有发布到宿主机和公网。
- [ ] 外层代理覆盖不可信的转发头。
- [ ] `/api-proxy/*` 返回 404。
- [ ] 浏览器中不存在完整 API Key。
- [ ] 根据服务器内存和 CDN 上限调整图片大小与并发。
- [ ] 已验证两个不同账号之间的浏览器数据隔离。
- [ ] 已告知用户图片只保存在当前浏览器并需要主动导出。
