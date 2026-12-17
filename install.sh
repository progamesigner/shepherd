#!/usr/bin/env sh
# Installs Shepherd into SHEPHERD_TARGET (default: $HOME). Run as `sh install.sh [--app-only | --cli-only]`.
set -eu
ROOT=$(cd "$(dirname "$0")" && pwd)
exec node "$ROOT/scripts/install.mjs" "$@"
