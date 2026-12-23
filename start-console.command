#!/bin/bash
# 启动本地服务并打开「山谷物件管理台」
cd "$(dirname "$0")" || exit 1
PORT=8790
if ! curl -s -o /dev/null "http://127.0.0.1:$PORT/console.html"; then
  nohup node server.js "$PORT" > /tmp/valley-server.log 2>&1 &
  sleep 1
fi
open "http://127.0.0.1:$PORT/console.html"
