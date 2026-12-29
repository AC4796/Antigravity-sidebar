#!/usr/bin/env sh
set -eu

ACTION="${1:-install}"
case "$ACTION" in
    install|uninstall) ;;
    *) printf '未知操作：%s\n' "$ACTION" >&2; exit 1 ;;
esac

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
SRC="$(CDPATH= cd -- "$SCRIPT_DIR/../plugin" && pwd -P)"
PLUGIN_ROOT="${AGY_SIDEBAR_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"
test ! -L "$PLUGIN_ROOT" || { printf '外掛根目錄為符號連結，請先確認路徑：%s\n' "$PLUGIN_ROOT" >&2; exit 1; }

if [ "$ACTION" = install ]; then
    test -f "$SRC/plugin.json" || { printf '缺少來源外掛清單：%s/plugin.json\n' "$SRC" >&2; exit 1; }
    mkdir -p -- "$PLUGIN_ROOT"
elif [ ! -d "$PLUGIN_ROOT" ]; then
    printf 'agy-sidebar 尚未安裝，已保留設定。\n'
    exit 0
fi

PLUGIN_ROOT="$(CDPATH= cd -- "$PLUGIN_ROOT" && pwd -P)"
DST="$PLUGIN_ROOT/agy-sidebar"
test ! -L "$DST" || { printf '目標路徑為符號連結，請先手動移除：%s\n' "$DST" >&2; exit 1; }
test "$DST" != "$SRC" || { printf '來源目錄與目標目錄不可相同。\n' >&2; exit 1; }

if [ "$ACTION" = uninstall ]; then
    if [ ! -L "$HOME/.gemini" ] && [ ! -L "$HOME/.gemini/config" ]; then
        if [ ! -L "$HOME/.gemini/config/agy-sidebar" ]; then
            rm -f -- "$HOME/.gemini/config/agy-sidebar/quota-export.json" "$HOME/.gemini/config/agy-sidebar/pet-quotes.json" "$HOME/.gemini/config/agy-sidebar/pet-state.json" "$HOME/.gemini/config/agy-sidebar/pet-cmd.jsonl"
            if [ ! -L "$HOME/.gemini/config/agy-sidebar/mascot" ]; then
                rm -f -- "$HOME/.gemini/config/agy-sidebar/mascot/mcp-say.json"
            fi
        fi
    fi
    if [ -d "$DST" ]; then
        rm -f -- "$DST/plugin.json"
        rm -rf -- "$DST"
        printf '已移除 %s\n' "$DST"
    else
        printf '尚未安裝：%s\n' "$DST"
    fi
    printf '已保留個人設定、貓貓語錄、自訂皮膚與自訂音效（~/.gemini/config/agy-sidebar/）。\n'
    exit 0
fi

mkdir -p -- "$DST"
MARKER="$DST/.update-in-progress"
test ! -L "$MARKER" || rm -f -- "$MARKER"
printf 'Updating agy-sidebar\n' > "$MARKER"
cleanup_install() {
    rm -f -- "$MARKER"
}
trap cleanup_install 0
trap 'exit 1' 1 2 15

find "$DST" ! -path "$DST" -prune ! -name '.update-in-progress' -exec rm -rf -- {} +
cp -RP "$SRC/." "$DST/"

printf '已安裝／更新 agy-sidebar 至 %s\n' "$DST"
printf '首次安裝請於 Antigravity 的 Plugins 面板中啟用「哈基米」。\n'
printf '本外掛僅使用側邊欄，無須啟用 --remote-debugging-port。\n'
