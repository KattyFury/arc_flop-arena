#!/bin/sh
# FLOP Arena installer for Mac, Linux and servers. Needs Docker. Run:  curl -fsSL https://arena.0xhieu.xyz/install.sh | sh
# It only writes inside one folder (default ~/flop-arena): a compose file and a .env with a random secret.
set -eu

HUB="${FLOP_ARENA_HUB:-https://arena.0xhieu.xyz}"
DIR="${FLOP_ARENA_DIR:-$HOME/flop-arena}"
PORT="${FLOP_ARENA_PORT:-8787}"

say() { printf '%s\n' "$*"; }
fail() { say "$*"; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Docker is not installed. Install it first (guide: $HUB/install), then run this again."
docker info >/dev/null 2>&1 || fail "Docker is installed but not running. Start Docker (Docker Desktop, or: sudo systemctl start docker), then run this again."
docker compose version >/dev/null 2>&1 || fail "This needs Docker Compose v2 (the 'docker compose' command). Update Docker and run this again."
command -v curl >/dev/null 2>&1 || fail "curl is needed to download the setup file."

mkdir -p "$DIR"
cd "$DIR"
say "Installing FLOP Arena in $DIR"

curl -fsSL "$HUB/docker-compose.install.yml" -o docker-compose.yml || fail "Could not download the setup file from $HUB."
rm -rf app && mkdir -p app
curl -fsSL "$HUB/app.tgz" | tar xzf - -C app || fail "Could not download the app from $HUB."

if [ ! -f .env ]; then
  secret="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  umask 077
  printf 'APP_SECRET=%s\nARENA_PORT=%s\n' "$secret" "$PORT" > .env
  say "Made a private secret in .env. Keep that file: it opens your wallet. Never share it."
fi

say "Setting up the app (a few minutes the first time)..."
docker compose up -d --build || fail "The setup failed. Check your internet connection and try again."

say "Waiting for it to start..."
i=0
until curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -gt 60 ] && fail "It did not start in time. Run 'docker compose logs' in $DIR to see why."
  sleep 2
done

say ""
say "Your Arena is running: http://localhost:$PORT"
say "On a server, open it through an SSH tunnel (see $HUB/install)."
say "Update later: run the same install command again. Your agents and wallet are kept."
