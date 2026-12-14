#!/usr/bin/env sh
# Installs Shepherd into SHEPHERD_TARGET (default: $HOME). Run it as `sh install.sh`.

set -e

ROOT=$(cd "$(dirname "$0")" && pwd)
TARGET=${SHEPHERD_TARGET:-$HOME}

info () {
    printf "\r [\033[00;34mINFO\033[0m] ➜ %s\n" "$*"
}

fail () {
    printf "\r\033[2K [\033[00;31mFAIL\033[0m] ✖ %s\n" "$*"
    exit 1
}

ensure () {
    mkdir -p "$(dirname "$1")"

    if [ -f "$1" ]; then
        cp "$1" "$1.bak"
        info "Backed up \"$1\" because file already existed"
    fi
}

[ -d "$TARGET" ] || fail "The target directory \"$TARGET\" does not exist."

info "Installing Shepherd into $TARGET"

install_app () {
    app="$TARGET/.config/herdr-app"
    # Each installed mod must contain regular files for all its relative imports.
    (cd "$ROOT" && find layouts mods -name test -prune -o -name .cache -prune -o \
        \( -type f -o -type l \) -print) | while IFS= read -r file; do
        ensure "$app/$file"
        cp -L "$ROOT/$file" "$app/$file"
    done

    keys="$app/keys.json"
    if command -v jq >/dev/null 2>&1; then
        ensure "$keys"
        [ -s "$keys" ] || echo '{}' > "$keys"
        jq -s '.[0] * .[1]' "$keys" "$ROOT/keys.json" > "$keys.tmp"
        mv "$keys.tmp" "$keys"
    else
        info "Skipped keys.json because jq is not installed"
    fi
}

install_cli () {
    for file in "$ROOT"/libexec/shepherd/*; do
        dest="$TARGET/.local/libexec/shepherd/${file##*/}"
        ensure "$dest"
        cp "$file" "$dest"
        chmod +x "$dest"
    done

    # Existing hooks may still call the original names.
    for name in shepherd shepherd-report shepherd-handoff shepherd-codex-statusline shepherd-copilot-status; do
        dest="$TARGET/.local/bin/$name"
        ensure "$dest"
        cp "$ROOT/bin/shepherd" "$dest"
        chmod +x "$dest"
    done

    # Copilot CLI reports its status to herdr-core through this hook (it has no OSC 7501
    # of its own yet). Only where Copilot CLI is set up.
    copilot="${COPILOT_HOME:-$TARGET/.copilot}"
    if [ -d "$copilot" ]; then
        ensure "$copilot/hooks/shepherd-status.json"
        cp "$ROOT/copilot/hooks/shepherd-status.json" "$copilot/hooks/shepherd-status.json"
    fi

    # OpenCode reports its session through a TUI plugin. Only where OpenCode is set up.
    opencode="$TARGET/.config/opencode"
    if [ -d "$opencode" ]; then
        for file in $(cd "$ROOT/opencode" && find plugins -type f); do
            ensure "$opencode/$file"
            cp "$ROOT/opencode/$file" "$opencode/$file"
        done
    fi
}

case "$*" in
    "") install_app; install_cli ;;
    --cli-only) install_cli ;;
    --app-only) install_app ;;
    *) fail "Usage: sh install.sh [--cli-only | --app-only]" ;;
esac

info "Installed Shepherd"
