#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

# jkclee123s-projects/spendy2, linked to jkclee123/spendy-2.0.
project_id=prj_hYaSeV0yz9zluLonSGOdzMr14sWK
team_id=team_NKYhzXQE2cxfyzT5jGgMLxjr
expected_username=jkclee123
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/spendy/vercel"

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

usage() {
  fail "Usage: bash scripts/vercel-cloud.sh setup | check | logs | list"
}

[[ $# == 1 ]] || usage
case "$1" in
  setup | check | logs | list) ;;
  *) usage ;;
esac

[[ "$config_dir" == /* ]] || fail "Use an absolute path for the Spendy Vercel config directory."
[[ ! -L "$config_dir" && ! -L "$config_dir/auth.json" && ! -L "$config_dir/config.json" ]] ||
  fail "The Spendy Vercel configuration must not use symlinks."

if [[ "$1" != setup ]]; then
  auth_file="$config_dir/auth.json"
  [[ -f "$auth_file" && -r "$auth_file" && -s "$auth_file" ]] ||
    fail "Missing Spendy Vercel login. Run: bash scripts/vercel-cloud.sh setup"
fi

vercel_cli=$(type -P vercel) || fail "Install the Vercel CLI first."
[[ "$vercel_cli" == /* ]] || vercel_cli="$PWD/$vercel_cli"

# Discard inherited Vercel settings by name without reading their values.
for name in ${!VERCEL_@}; do
  unset -v "$name"
done
export VERCEL_ORG_ID="$team_id" VERCEL_PROJECT_ID="$project_id"

# Give the CLI an empty working directory so it cannot use the repo's links.
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/spendy-vercel.XXXXXXXX")
trap 'rm -rf -- "$work_dir"' EXIT

cloud() (
  cd -- "$work_dir" || exit 1
  "$vercel_cli" "$@" --global-config "$config_dir"
)

if [[ "$1" == setup ]]; then
  mkdir -p -- "$config_dir"
  cloud login
  set -- check
fi

username=$(cloud whoami --non-interactive) || fail "Could not verify the Spendy Vercel login."
[[ "$username" == "$expected_username" ]] ||
  fail "Expected $expected_username. Run: bash scripts/vercel-cloud.sh setup"

case "$1" in
  check)
    printf 'Vercel account: %s\n' "$username"
    cloud project inspect "$project_id" --scope "$team_id" --non-interactive
    ;;
  logs)  cloud logs --project "$project_id" --scope "$team_id" --non-interactive ;;
  list)  cloud list "$project_id" --scope "$team_id" --non-interactive ;;
esac
