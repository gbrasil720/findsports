#!/usr/bin/env bash
# Abre o build de simulador e confere que o app não cai na abertura: erro de
# JavaScript no build de release fecha o app (RCTFatal), e módulo nativo que
# falta também. Tira um print para o artifact do job.
#
#   apps/mobile/scripts/release/smoke-simulator.sh <Onside.app> <print.png>
set -euo pipefail

APP=$1
SHOT=$2
BUNDLE=sh.onside.app
WAIT=${SMOKE_WAIT:-45}

# O 17e é o 390 x 844 do design; sem ele, o primeiro iPhone disponível.
DEVICE=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
devs = [d for r in json.load(sys.stdin)["devices"].values() for d in r if d["name"].startswith("iPhone")]
pick = next((d for d in devs if d["name"] == "iPhone 17e"), devs[0] if devs else None)
print(pick["udid"] if pick else "")')
[ -n "$DEVICE" ] || { echo "nenhum simulador de iPhone disponível"; exit 1; }

xcrun simctl boot "$DEVICE" 2>/dev/null || true
xcrun simctl bootstatus "$DEVICE" -b >/dev/null
xcrun simctl install "$DEVICE" "$APP"
xcrun simctl launch "$DEVICE" "$BUNDLE"
sleep "$WAIT"

xcrun simctl io "$DEVICE" screenshot "$SHOT" >/dev/null 2>&1 || true
LOG=$(xcrun simctl spawn "$DEVICE" log show --last "$((WAIT + 30))s" --style compact \
  --predicate 'process == "Onside"' 2>/dev/null || true)

if echo "$LOG" | grep -E "Unhandled JS Exception|RCTFatal|Terminating app due to uncaught exception" >&2; then
  echo "o app registrou erro fatal na abertura" >&2
  exit 1
fi
# Numa variável: com `pipefail`, o `grep -q` fecha o pipe ao achar e o
# `launchctl` morre com SIGPIPE, o que parecia queda do app.
RUNNING=$(xcrun simctl spawn "$DEVICE" launchctl list)
if ! grep -q "UIKitApplication:$BUNDLE" <<<"$RUNNING"; then
  echo "o app caiu nos primeiros ${WAIT}s" >&2
  echo "$LOG" | tail -40 >&2
  exit 1
fi
echo "app de pé depois de ${WAIT}s"
