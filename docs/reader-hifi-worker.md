# PaperReader 高保真翻译服务部署说明（BabelDOC Worker）

PaperReader 的「高保真」视图调用独立 Python 服务 `services/babeldoc-worker`，使用 **BabelDOC 0.8.2** 在 PDF 内容流层面重排中文，原样保留数学公式、图表、表格与多栏版式，并同步论文术语表。

前端先通过 `GET /api/reader/hifi/ticket` 获取 2 小时有效的 HMAC 票据，再由浏览器直接访问 worker 的 `/v1/jobs` 接口，避免大体积 PDF 经过 EdgeOne Serverless 函数。

> **许可提醒**：BabelDOC 及其依赖包含 AGPL-3.0 组件。本方案面向个人自用与自托管场景；如果未来计划对外公开提供服务，请先评估开源义务。

## 1. 环境变量

站点后端（本地 `.env` 或 EdgeOne Pages 环境变量）：

- `HIFI_WORKER_URL`：worker 可访问基址（本地如 `http://127.0.0.1:8765`，线上必须是 HTTPS 域名，如 `https://hifi.example.com`）
- `HIFI_WORKER_SECRET`：与 worker 共享的随机密钥，**至少 32 位**（可用 `openssl rand -hex 32` 生成）

worker 服务（`services/babeldoc-worker/.env` 或容器环境变量）：

- `HIFI_WORKER_SECRET`：与站点后端完全一致
- `DEEPSEEK_API_KEY`：DeepSeek API Key
- `DEEPSEEK_MODEL`：默认 `deepseek-chat`
- `DEEPSEEK_BASE_URL`：默认 `https://api.deepseek.com/v1`
- `HIFI_ALLOWED_ORIGINS`：允许浏览器直连的站点域名（逗号分隔，如 `http://localhost:3000,https://temporalsync.online`）
- 可选：`HIFI_QPS`（默认 `8`）、`HIFI_MAX_CONCURRENT_JOBS`（默认 `1`）、`HIFI_MAX_PDF_MB`（默认 `80`）、`HIFI_KEEP_DAYS`（默认 `45`）、`HIFI_DATA_DIR`（默认 `./data`）

## 2. 本机 Mac 开发运行

```bash
# 终端 1：启动 BabelDOC worker（自动读取仓库根目录 .env 和 worker/.env）
services/babeldoc-worker/start-local.sh

# 终端 2：启动 TemporalSync
npm run dev
```

打开 `http://localhost:3000/reader`，解锁后导入或打开论文，切换到工具栏的 **高保真** 标签即可生成并对照阅读。译文 PDF 同时缓存在浏览器 IndexedDB 和 worker 的 `data/` 目录中。

### 局域网平板访问

1. 在 Mac 上查看局域网 IP（例如 `192.168.1.20`）。
2. 将站点 `HIFI_WORKER_URL` 改为 `http://192.168.1.20:8765`。
3. 在 `services/babeldoc-worker/.env` 中设置：
   ```env
   HIFI_ALLOWED_ORIGINS=http://localhost:3000,http://192.168.1.20:3000
   ```
4. 重启 `start-local.sh` 和 `npm run dev`，在平板浏览器访问 `http://192.168.1.20:3000/reader`。

> 注意：HTTPS 线上页面（`https://temporalsync.online`）无法直接请求 `http://` 局域网地址（会被浏览器混合内容策略拦截），线上使用需按下一节部署 HTTPS worker。

## 3. 云主机部署

### 方式一：2 核 2G 腾讯云轻量一键部署（推荐，默认域名 `pdf.temporalsync.online`）

2G 内存机器不建议跑 Docker，推荐直接用 [deploy-lighthouse.sh](../services/babeldoc-worker/deploy-lighthouse.sh)（自动配 **4 GB Swap**、Python 3.11/3.12 虚拟环境、`systemd` 守护进程、按 8 页分片压低峰值内存 `HIFI_MAX_PAGES_PER_PART=8`，以及 Caddy 自动申请 HTTPS 证书）。

1. **域名解析**：在 DNS 控制台添加 A 记录 `pdf.temporalsync.online` → 轻量服务器公网 IP。
2. **防火墙放行**：在腾讯云轻量控制台「防火墙」中放行 TCP `80` 和 `443` 端口（`8765` 只监听 `127.0.0.1`，无需对外开放）。
   > 若服务器在中国大陆地域，使用 80/443 端口绑定域名需先完成 ICP 备案；若为香港/新加坡/海外地域，解析生效后即可直接签发 HTTPS 证书。
3. **在 OrcaTerm 执行一键部署**（可重复执行，幂等）：
   ```bash
   curl -fsSL https://raw.githubusercontent.com/Zsl-w/TemporalSync/feat/reader-hifi-babeldoc/services/babeldoc-worker/deploy-lighthouse.sh -o /tmp/deploy-lighthouse.sh
   sudo bash /tmp/deploy-lighthouse.sh
   ```
   按提示确认域名（默认 `pdf.temporalsync.online`）、跨域白名单（默认 `https://temporalsync.online,https://www.temporalsync.online`），并输入 `DEEPSEEK_API_KEY`（不回显）；`HIFI_WORKER_SECRET` 留空自动生成。
4. **查看生成的共享密钥并填入 EdgeOne Pages**：
   ```bash
   sudo grep '^HIFI_WORKER_SECRET=' /etc/babeldoc-worker.env
   ```
5. **验证 HTTPS**：
   ```bash
   curl https://pdf.temporalsync.online/healthz
   ```

### 方式二：Docker 部署（2 核 4G 及以上）

```bash
cd services/babeldoc-worker
docker build -t ts-babeldoc-worker .

docker run -d --name babeldoc-worker --restart unless-stopped \
  -p 127.0.0.1:8765:8765 \
  -v /srv/babeldoc-data:/data \
  --env-file /srv/babeldoc-worker.env \
  ts-babeldoc-worker
```

`/srv/babeldoc-worker.env` 只需填写：

```env
HIFI_WORKER_SECRET=<与 EdgeOne Pages 完全一致的 32+ 位密钥>
DEEPSEEK_API_KEY=<你的 DeepSeek Key>
DEEPSEEK_MODEL=deepseek-chat
HIFI_ALLOWED_ORIGINS=https://temporalsync.online
```

### HTTPS 反向代理（Caddy 示例）

```caddyfile
hifi.example.com {
    request_body {
        max_size 85MB
    }
    reverse_proxy 127.0.0.1:8765
}
```

### 连接线上站点

在 EdgeOne Pages 项目环境变量中添加：

- `HIFI_WORKER_URL=https://hifi.example.com`
- `HIFI_WORKER_SECRET=<与 worker 一致的密钥>`

重新部署后，Mac、iPad、手机访问线上 `/reader` 均可直接调用同一个 BabelDOC 服务并共享服务端译文缓存。

## 4. 常用排查

- **提示“无法连接 BabelDOC 高保真翻译服务”**：检查 `curl <HIFI_WORKER_URL>/healthz` 是否返回 `{"ok": true, ...}`，以及 `HIFI_ALLOWED_ORIGINS` 是否精确包含当前浏览器地址栏的 origin（含协议和端口，末尾不带 `/`）。
- **提示 503“尚未在服务端配置”**：检查站点后端是否设置了 `HIFI_WORKER_URL` 与长度 ≥ 32 字符的 `HIFI_WORKER_SECRET`。
- **更新术语表后想重新生成**：回到 **高保真** 视图点击 **术语已更新 · 重新翻译**，会带 `force=true` 覆盖旧缓存并重新生成译文 PDF。
- **磁盘清理**：worker 启动时会自动清理超过 `HIFI_KEEP_DAYS` 天的任务目录。
