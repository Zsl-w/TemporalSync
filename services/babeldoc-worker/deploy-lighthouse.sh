#!/usr/bin/env bash
# Idempotent one-click deployment for TemporalSync BabelDOC Worker
# Target: fresh 2C 2G Tencent Cloud Lighthouse (Ubuntu 22.04/24.04 or Debian 12)
# Usage:  sudo bash deploy-lighthouse.sh
#
# Optional env overrides (skips interactive prompts):
#   DOMAIN=pdf.temporalsync.online
#   ALLOWED_ORIGINS=https://temporalsync.online,https://www.temporalsync.online
#   DEEPSEEK_API_KEY=...
#   HIFI_WORKER_SECRET=...
#   REPO_URL=https://github.com/Zsl-w/TemporalSync.git
#   BRANCH=feat/reader-hifi-babeldoc
set -euo pipefail

APP_DIR="/opt/babeldoc-worker"
DATA_DIR="/srv/babeldoc-data"
ENV_FILE="/etc/babeldoc-worker.env"
SERVICE_FILE="/etc/systemd/system/babeldoc-worker.service"
SERVICE_USER="babeldoc"
REPO_URL="${REPO_URL:-https://github.com/Zsl-w/TemporalSync.git}"
BRANCH="${BRANCH:-feat/reader-hifi-babeldoc}"
WORKER_FILES=(app.py run_job.py selective_filter.py status.py ticket.py title_align.py requirements.txt)

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 运行：sudo bash $0" >&2
  exit 1
fi

echo "==> [1/7] 检查并配置 4GB Swap（2G 内存防 OOM）"
SWAP_TOTAL_MB="$(free -m | awk '/^Swap:/ {print $2}')"
if [ "${SWAP_TOTAL_MB:-0}" -lt 2048 ] && [ ! -f /swapfile ]; then
  if command -v fallocate >/dev/null 2>&1; then
    fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096 status=progress
  else
    dd if=/dev/zero of=/swapfile bs=1M count=4096 status=progress
  fi
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
  echo 'vm.swappiness=20' > /etc/sysctl.d/99-babeldoc-swap.conf
  sysctl -p /etc/sysctl.d/99-babeldoc-swap.conf >/dev/null || true
else
  echo "    已存在 Swap (${SWAP_TOTAL_MB:-0} MB)，跳过。"
fi

echo "==> [2/7] 安装系统依赖与 Caddy"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates git openssl libgl1 libglib2.0-0 software-properties-common

if ! command -v caddy >/dev/null 2>&1; then
  apt-get install -y caddy || {
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https gnupg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y
    apt-get install -y caddy
  }
fi

echo "==> [3/7] 检查 Python 版本（要求 3.11–3.14）"
pick_python() {
  for bin in python3.12 python3.11 python3; do
    if command -v "$bin" >/dev/null 2>&1; then
      if "$bin" -c 'import sys; raise SystemExit(0 if (3,11) <= sys.version_info[:2] < (3,15) else 1)' 2>/dev/null; then
        command -v "$bin"
        return 0
      fi
    fi
  done
  return 1
}

PYTHON_BIN="$(pick_python || true)"
if [ -z "$PYTHON_BIN" ]; then
  echo "    系统默认 Python 不在 3.11–3.14 范围内，正在安装 python3.11..."
  add-apt-repository -y ppa:deadsnakes/ppa
  apt-get update -y
  apt-get install -y python3.11 python3.11-venv
  PYTHON_BIN="$(command -v python3.11)"
else
  PY_VER="$("$PYTHON_BIN" -c 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}")')"
  apt-get install -y "python${PY_VER}-venv" || apt-get install -y python3-venv
fi
echo "    使用 Python: $PYTHON_BIN ($("$PYTHON_BIN" --version))"

echo "==> [4/7] 创建运行用户并部署 Worker 代码"
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "/home/$SERVICE_USER" --shell /usr/sbin/nologin "$SERVICE_USER"
fi
mkdir -p "$APP_DIR" "$DATA_DIR"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HAS_LOCAL_FILES=1
for f in "${WORKER_FILES[@]}"; do
  if [ ! -f "$SCRIPT_DIR/$f" ]; then
    HAS_LOCAL_FILES=0
    break
  fi
done

if [ "$HAS_LOCAL_FILES" -eq 1 ]; then
  for f in "${WORKER_FILES[@]}"; do
    cp "$SCRIPT_DIR/$f" "$APP_DIR/$f"
  done
else
  TMP_CLONE="$(mktemp -d)"
  trap 'rm -rf "$TMP_CLONE"' EXIT
  echo "    本地未检测到 Worker 文件，正在从 $REPO_URL ($BRANCH) 拉取..."
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$TMP_CLONE/repo"
  for f in "${WORKER_FILES[@]}"; do
    cp "$TMP_CLONE/repo/services/babeldoc-worker/$f" "$APP_DIR/$f"
  done
fi
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR" "$DATA_DIR" "/home/$SERVICE_USER"

echo "==> [5/7] 创建虚拟环境、安装依赖并预热 DocLayout 模型"
if [ ! -x "$APP_DIR/.venv/bin/python" ]; then
  sudo -u "$SERVICE_USER" "$PYTHON_BIN" -m venv "$APP_DIR/.venv"
fi
sudo -u "$SERVICE_USER" "$APP_DIR/.venv/bin/pip" install --upgrade pip \
  -i https://mirrors.cloud.tencent.com/pypi/simple \
  --extra-index-url https://pypi.tuna.tsinghua.edu.cn/simple
sudo -u "$SERVICE_USER" "$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/requirements.txt" \
  -i https://mirrors.cloud.tencent.com/pypi/simple \
  --extra-index-url https://pypi.tuna.tsinghua.edu.cn/simple
sudo -u "$SERVICE_USER" "$APP_DIR/.venv/bin/babeldoc" --warmup

echo "==> [6/7] 配置环境变量"
existing_env_val() {
  local key="$1"
  if [ -f "$ENV_FILE" ]; then
    grep -E "^${key}=" "$ENV_FILE" | head -n1 | cut -d= -f2- || true
  fi
}

DEFAULT_DOMAIN="$(existing_env_val HIFI_PUBLIC_DOMAIN)"
DEFAULT_DOMAIN="${DEFAULT_DOMAIN:-pdf.temporalsync.online}"
if [ -z "${DOMAIN:-}" ]; then
  read -r -p "请输入 Worker 域名 [${DEFAULT_DOMAIN}]: " DOMAIN
fi
DOMAIN="${DOMAIN:-$DEFAULT_DOMAIN}"
DOMAIN="${DOMAIN#https://}"
DOMAIN="${DOMAIN#http://}"
DOMAIN="${DOMAIN%/}"

DEFAULT_ORIGINS="$(existing_env_val HIFI_ALLOWED_ORIGINS)"
DEFAULT_ORIGINS="${DEFAULT_ORIGINS:-https://temporalsync.online,https://www.temporalsync.online}"
if [ -z "${ALLOWED_ORIGINS:-}" ]; then
  read -r -p "请输入允许跨域访问的站点 Origin [${DEFAULT_ORIGINS}]: " ALLOWED_ORIGINS
fi
ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-$DEFAULT_ORIGINS}"

EXISTING_API_KEY="$(existing_env_val DEEPSEEK_API_KEY)"
if [ -z "${DEEPSEEK_API_KEY:-}" ]; then
  if [ -n "$EXISTING_API_KEY" ]; then
    DEEPSEEK_API_KEY="$EXISTING_API_KEY"
    echo "    复用 $ENV_FILE 中已有的 DEEPSEEK_API_KEY。"
  else
    read -r -s -p "请输入 DEEPSEEK_API_KEY（输入时不回显）: " DEEPSEEK_API_KEY
    echo
  fi
fi
if [ -z "${DEEPSEEK_API_KEY:-}" ]; then
  echo "DEEPSEEK_API_KEY 不能为空。" >&2
  exit 1
fi

EXISTING_SECRET="$(existing_env_val HIFI_WORKER_SECRET)"
if [ -z "${HIFI_WORKER_SECRET:-}" ]; then
  if [ "${#EXISTING_SECRET}" -ge 32 ]; then
    HIFI_WORKER_SECRET="$EXISTING_SECRET"
    echo "    复用 $ENV_FILE 中已有的 HIFI_WORKER_SECRET。"
  else
    HIFI_WORKER_SECRET="$(openssl rand -hex 32)"
    echo "    已自动生成 64 位 HIFI_WORKER_SECRET（保存于 $ENV_FILE）。"
  fi
fi
if [ "${#HIFI_WORKER_SECRET}" -lt 32 ]; then
  echo "HIFI_WORKER_SECRET 长度必须 >= 32 个字符。" >&2
  exit 1
fi

cat > "$ENV_FILE" <<EOF
HIFI_PUBLIC_DOMAIN=${DOMAIN}
HIFI_WORKER_SECRET=${HIFI_WORKER_SECRET}
DEEPSEEK_API_KEY=${DEEPSEEK_API_KEY}
DEEPSEEK_MODEL=deepseek-chat
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
HIFI_ALLOWED_ORIGINS=${ALLOWED_ORIGINS}
HIFI_QPS=8
HIFI_MAX_CONCURRENT_JOBS=1
HIFI_MAX_PAGES_PER_PART=8
HIFI_MAX_PDF_MB=80
HIFI_KEEP_DAYS=45
HIFI_DATA_DIR=${DATA_DIR}
EOF
chown "$SERVICE_USER:$SERVICE_USER" "$ENV_FILE"
chmod 600 "$ENV_FILE"

echo "==> [7/7] 启动 systemd 服务与 Caddy HTTPS"
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=TemporalSync BabelDOC Hi-Fi Translation Worker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${APP_DIR}/.venv/bin/uvicorn app:app --host 127.0.0.1 --port 8765 --proxy-headers
Restart=always
RestartSec=3
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/caddy/Caddyfile <<EOF
${DOMAIN} {
    request_body {
        max_size 85MB
    }
    reverse_proxy 127.0.0.1:8765
}
EOF

systemctl daemon-reload
systemctl enable --now babeldoc-worker
systemctl restart babeldoc-worker
systemctl enable --now caddy
systemctl reload caddy || systemctl restart caddy

echo "==> 检查本地健康接口"
OK=0
for _ in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:8765/healthz; then
    echo
    OK=1
    break
  fi
  sleep 1
done
if [ "$OK" -ne 1 ]; then
  echo "Worker 未在 15 秒内就绪，请查看日志：journalctl -u babeldoc-worker -n 50 --no-pager" >&2
  exit 1
fi

cat <<EOF

部署完成！下一步在 EdgeOne Pages 控制台 → 项目设置 → 环境变量 添加：
  HIFI_WORKER_URL=https://${DOMAIN}
  HIFI_WORKER_SECRET=<见服务器上的 ${ENV_FILE}>

查看 HIFI_WORKER_SECRET（请勿公开泄露）：
  sudo grep '^HIFI_WORKER_SECRET=' ${ENV_FILE}

验证 HTTPS 证书与健康检查：
  curl https://${DOMAIN}/healthz

常用运维命令：
  sudo systemctl status babeldoc-worker caddy
  sudo journalctl -u babeldoc-worker -f
EOF
