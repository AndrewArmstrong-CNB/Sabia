#!/usr/bin/env bash
#
# Updates the Sabiá server to the newest GitHub release. The installer puts this
# script at /usr/local/bin/update, so on the server it is just:
#
#   update
#
# It downloads the release for this machine, checks its sha256, replaces
# /usr/local/bin/sabia, restarts the service and goes back to the previous
# binary if the new one does not start. Data and settings are not touched.
#
# A server that runs in Docker from a clone of the repository (/opt/sabia, or the
# folder in SABIA_DOCKER_DIR) is updated differently: the clone moves to the newest
# release, the image is rebuilt and the container recreated, and both go back to
# the previous version if the new container does not answer.

set -euo pipefail

REPO="${SABIA_REPO:-AndrewArmstrong-CNB/Sabia}"
BIN="/usr/local/bin/sabia"
SERVICE="sabia"

say() { printf '==> %s\n' "$*"; }
die() { printf 'erro: %s\n' "$*" >&2; exit 1; }

latest_release() {
  local page
  page="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")"     || die "não foi possível consultar as versões publicadas"
  page="${page##*/}"
  [[ "$page" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "ainda não há versão publicada"
  printf '%s' "$page"
}

docker_checkout() {
  local candidate
  for candidate in "${SABIA_DOCKER_DIR:-}" /opt/sabia; do
    if [[ -n "$candidate" && -d "$candidate/.git" && -f "$candidate/docker/compose.yaml" ]]; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

update_docker() {
  local repo="$1" latest old_head
  for tool in git docker curl; do
    command -v "$tool" >/dev/null 2>&1 || die "falta o programa $tool"
  done
  latest="$(latest_release)"
  cd "$repo"
  git fetch --quiet --tags origin || die "não foi possível baixar as versões do GitHub"
  git rev-parse -q --verify "refs/tags/${latest}^{commit}" >/dev/null     || die "a versão ${latest} não está no repositório"
  old_head="$(git rev-parse HEAD)"
  if [[ "$old_head" == "$(git rev-parse "${latest}^{commit}")" ]]     && [[ "$(docker inspect -f '{{.State.Running}}' sabia 2>/dev/null || true)" == "true" ]]; then
    say "o Sabiá já está na versão ${latest}"
    return 0
  fi
  say "atualizando a versão instalada para ${latest} (a imagem é reconstruída, pode levar vários minutos)"

  git merge --ff-only --quiet "$latest"     || die "não foi possível mover ${repo} para ${latest}: há alterações locais em arquivos do projeto"
  docker tag sabia:latest sabia:previous 2>/dev/null || true

  cd "$repo/docker"
  local ok=0
  if docker compose up -d --build; then
    # The service answers on its published port when it is really up.
    local tries
    for tries in $(seq 1 30); do
      if curl -fsS -o /dev/null "http://127.0.0.1:64448/api/auth/status"; then
        ok=1
        break
      fi
      sleep 3
    done
  fi

  if [[ "$ok" -ne 1 ]]; then
    say "a versão nova não respondeu; voltando para a anterior"
    cd "$repo"
    git reset --hard --quiet "$old_head"
    if docker image inspect sabia:previous >/dev/null 2>&1; then
      docker tag sabia:previous sabia:latest
      (cd "$repo/docker" && docker compose up -d --no-build --force-recreate)
    fi
    die "atualização desfeita; veja: docker logs sabia --tail 50"
  fi
  docker image prune -f >/dev/null 2>&1 || true
  say "pronto: Sabiá ${latest} em execução"
}

[[ $EUID -eq 0 ]] || die "rode como root (sudo update)"
if [[ ! -x "$BIN" ]] && repo="$(docker_checkout)"; then
  update_docker "$repo"
  exit 0
fi

for tool in curl tar sha256sum systemctl; do
  command -v "$tool" >/dev/null 2>&1 || die "falta o programa $tool"
done
[[ -x "$BIN" ]] || die "$BIN não existe: instale o Sabiá primeiro"

case "$(uname -m)" in
  x86_64 | amd64) target="x86_64-unknown-linux-gnu" ;;
  aarch64 | arm64) target="aarch64-unknown-linux-gnu" ;;
  *) die "arquitetura sem versão publicada: $(uname -m)" ;;
esac

page="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")" \
  || die "não foi possível consultar as versões publicadas"
latest="${page##*/}"
[[ "$latest" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "ainda não há versão publicada"

installed="$(cat "${BIN}.tag" 2>/dev/null || true)"
if [[ "$installed" == "$latest" ]]; then
  say "o Sabiá já está na versão ${latest}"
  exit 0
fi
say "atualizando ${installed:-a versão instalada} para ${latest}"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
base="https://github.com/${REPO}/releases/download/${latest}/sabia-server-${target}.tar.gz"
curl -fsSL "$base" -o "$tmp/sabia.tar.gz" || die "falha ao baixar ${base}"
curl -fsSL "${base}.sha256" -o "$tmp/sabia.sha256" || die "esta versão não publicou o arquivo de verificação"
expected="$(awk 'NF { print $1; exit }' "$tmp/sabia.sha256")"
echo "${expected}  ${tmp}/sabia.tar.gz" | sha256sum -c --strict --status - \
  || die "a verificação do arquivo baixado falhou; nada foi alterado"
tar -xzf "$tmp/sabia.tar.gz" -C "$tmp" sabia
[[ -x "$tmp/sabia" ]] || die "o pacote não traz o programa 'sabia'"

cp -p "$BIN" "${BIN}.previous"
install -m 0755 -o root -g root "$tmp/sabia" "$BIN"
systemctl restart "$SERVICE"

# Give the service a moment, then make sure it stayed up.
sleep 4
if ! systemctl is-active --quiet "$SERVICE"; then
  say "a versão nova não iniciou; voltando para a anterior"
  install -m 0755 -o root -g root "${BIN}.previous" "$BIN"
  systemctl restart "$SERVICE"
  die "atualização desfeita; veja: journalctl -u ${SERVICE} -n 50"
fi

printf '%s\n' "$latest" > "${BIN}.tag"
rm -f "${BIN}.etag"
say "pronto: Sabiá ${latest} em execução"
