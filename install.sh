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

for file in $(cd "$ROOT" && find layouts mods -type f); do
    ensure "$TARGET/.config/herdr-app/$file"
    cp "$ROOT/$file" "$TARGET/.config/herdr-app/$file"
done

# Shepherd's keys go in as their own sections; the person's other keys stay as they are.
keys="$TARGET/.config/herdr-app/keys.json"
if command -v jq >/dev/null 2>&1; then
    ensure "$keys"
    [ -s "$keys" ] || echo '{}' > "$keys"
    jq -s '.[0] * .[1]' "$keys" "$ROOT/keys.json" > "$keys.tmp" && mv "$keys.tmp" "$keys"
else
    info "Skipped keys.json because jq is not installed"
fi

for file in $(cd "$ROOT/bin" && find . -type f); do
    ensure "$TARGET/.local/bin/$file"
    cp "$ROOT/bin/$file" "$TARGET/.local/bin/$file"
    chmod +x "$TARGET/.local/bin/$file"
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

info "Installed Shepherd"
