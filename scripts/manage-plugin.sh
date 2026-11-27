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

if [ "$ACTION" = install ]; then
    test -f "$SRC/plugin.json" || { printf '缺少來源插件清單：%s/plugin.json\n' "$SRC" >&2; exit 1; }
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
    rm -rf -- "$DST"
    printf '已移除 %s\n已保留個人設定（~/.gemini/config/agy-sidebar/settings.json）。\n' "$DST"
    exit 0
fi

mkdir -p -- "$DST"
MARKER="$DST/.update-in-progress"
printf 'Updating agy-sidebar\n' > "$MARKER"
trap 'rm -f -- "$MARKER"' 0
trap 'exit 1' 1 2 15

find "$DST" ! -path "$DST" -prune ! -name '.update-in-progress' -exec rm -rf -- {} +
cp -R "$SRC/." "$DST/"

printf '已安裝／更新 agy-sidebar 至 %s\n' "$DST"
printf '首次安裝請於 Antigravity 的 Plugins 面板中啟用「Antigravity 側邊欄監控」。\n'
printf '本插件僅使用側邊欄，無須啟用 --remote-debugging-port。\n'
