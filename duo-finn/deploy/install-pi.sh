#!/usr/bin/env bash
# Instala o Duo Finn como serviço no Raspberry Pi (ou qualquer Linux com systemd).
# Uso (dentro da pasta do projeto):  bash deploy/install-pi.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="${SUDO_USER:-$USER}"
PORT="${PORT:-3000}"

echo ""
echo "  Duo Finn — instalação"
echo "  pasta: $APP_DIR   usuário: $APP_USER   porta: $PORT"
echo ""

# 1) Node.js 22.13 ou mais novo (traz o SQLite embutido, sem compilar nada)
if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js não encontrado. Instale o Node 22 e rode este script de novo:"
  echo "    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -"
  echo "    sudo apt-get install -y nodejs"
  exit 1
fi
NODE_OK=$(node -e 'const [a,b]=process.versions.node.split(".").map(Number);console.log(a>22||(a===22&&b>=13)?1:0)')
if [ "$NODE_OK" != "1" ]; then
  echo "  Seu Node é $(node -v); o Duo Finn precisa do 22.13 ou mais novo:"
  echo "    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -"
  echo "    sudo apt-get install -y nodejs"
  exit 1
fi
echo "  ✓ Node $(node -v)"

# 2) dependências e configuração
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || npm install --omit=dev --no-audit --no-fund >/dev/null
echo "  ✓ dependências instaladas"
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/^PORT=.*/PORT=$PORT/" .env
  echo "  ✓ .env criado (edite se quiser mudar a porta ou usar Postgres)"
fi
mkdir -p data

# 3) autoteste rápido (banco temporário, não mexe nos seus dados)
if npm run --silent check >/tmp/duofinn-check.log 2>&1; then
  echo "  ✓ autoteste passou"
else
  echo "  ✗ o autoteste falhou — veja /tmp/duofinn-check.log"
  exit 1
fi

# 4) serviço systemd (inicia com o Pi e reinicia se cair)
NODE_BIN="$(command -v node)"
sudo tee /etc/systemd/system/duofinn.service >/dev/null <<UNIT
[Unit]
Description=Duo Finn (finanças em casal)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
ExecStart=$NODE_BIN --disable-warning=ExperimentalWarning src/server/node.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=read-only
ReadWritePaths=$APP_DIR/data

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now duofinn >/dev/null 2>&1
sleep 2
if systemctl is-active --quiet duofinn; then
  IP=$(hostname -I 2>/dev/null | awk '{print $1}')
  echo "  ✓ serviço rodando"
  echo ""
  echo "  Abra no navegador:  http://${IP:-localhost}:$PORT"
  echo "  Logs:               journalctl -u duofinn -f"
  echo "  Para acessar de fora de casa, veja a seção 'Acesso de qualquer lugar' do README."
  echo ""
else
  echo "  ✗ o serviço não subiu. Veja: journalctl -u duofinn -n 50"
  exit 1
fi
