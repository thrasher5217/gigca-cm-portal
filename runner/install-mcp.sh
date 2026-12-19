#!/bin/zsh
# Install separately from the existing runner. No approvals, Chrome or runner restart.
set -eu
label=com.gigacm.launchpoint
plist="$HOME/Library/LaunchAgents/$label.plist"
dir="${0:A:h:h}"
cd "$dir"
node_bin="$(command -v node)"
claude_bin="$(command -v claude || true)"
[[ -x "$claude_bin" ]] || claude_bin="$HOME/.local/bin/claude"
[[ -x "$claude_bin" && -s "$HOME/.gigacm/runner_token" ]] || { print -u2 'Claude Code and the existing runner are required'; exit 1; }
[[ ! -e "$plist" ]] || { print -u2 'Launchpoint worker already installed'; exit 1; }
"$node_bin" -e 'if(+process.versions.node.split(".")[0]<18)process.exit(1)'
export GIGACM_CLAUDE="$claude_bin"
"$node_bin" runner/mcp-reader.js --check
mkdir -p "${plist:h}" "$HOME/Library/Logs"
umask 077
"$node_bin" - "$plist" "$label" <<'JS'
const fs=require('node:fs'),path=require('node:path');
const [, ,file,label]=process.argv;
const esc=x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const dir=process.cwd(), bin=process.execPath, cli=process.env.GIGACM_CLAUDE;
const search=[path.dirname(bin),path.dirname(cli),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'].join(':');
fs.writeFileSync(file,`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>WorkingDirectory</key><string>${esc(dir)}</string>
<key>ProgramArguments</key><array><string>${esc(bin)}</string><string>runner/mcp-reader.js</string><string>--worker</string></array>
<key>EnvironmentVariables</key><dict><key>GIGACM_CLAUDE</key><string>${esc(cli)}</string><key>PATH</key><string>${esc(search)}</string></dict>
<key>StandardErrorPath</key><string>${esc(process.env.HOME)}/Library/Logs/gigacm-mcp.log</string>
<key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
</dict></plist>`,{flag:'wx'});
JS
plutil -lint "$plist"
launchctl bootstrap "gui/$UID" "$plist"
