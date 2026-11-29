#!/bin/sh
# お手伝いプログラムを、Mac にログインしたら自動で起動するようにする（止まっても自動で再起動）
#   入れる:  sh ~/learningapp/helper/autostart.sh install
#   外す:    sh ~/learningapp/helper/autostart.sh uninstall
#   様子:    sh ~/learningapp/helper/autostart.sh status
set -e
LABEL=com.learningapp.phrase-helper
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/phrase-helper.log"
HERE="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="gui/$(id -u)"

case "${1:-install}" in
  install)
    NODE="$(command -v node)"
    CLAUDE_DIR="$(dirname "$(command -v claude)")"
    [ -n "$NODE" ] || { echo "node が見つかりません"; exit 1; }
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$HERE/server.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>$HERE</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>$HOME</string>
    <key>PATH</key><string>$CLAUDE_DIR:$(dirname "$NODE"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "自動起動を設定しました（記録: $LOG）"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "自動起動を外しました"
    ;;
  status)
    launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E "state|pid|last exit" || echo "自動起動は設定されていません"
    tail -n 5 "$LOG" 2>/dev/null || true
    ;;
  *)
    echo "使い方: sh autostart.sh install | uninstall | status"; exit 1
    ;;
esac
