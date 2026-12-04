#!/bin/sh
# Claude Desktop may start with a shorter PATH than the user's terminal.
PATH="${PATH:+$PATH:}/opt/homebrew/bin:/usr/local/bin"
export PATH
if ! command -v npx >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
  echo 'Baileys MCP necesita Node.js 24 o posterior y npm en el PATH de Claude Desktop.' >&2
  exit 1
fi
bundle_dir=$(dirname "$0")
exec npx --yes "--package=$bundle_dir/server.tgz" baileys-whatsapp-mcp
