#!/bin/bash
set -eu
cd "$(dirname "$0")"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
app="$HOME/.local/share/orbit/app"
bin="$HOME/.local/bin"
units="$HOME/.config/systemd/user"
launchers="$HOME/.local/share/applications"
umask 077
mkdir -p "$app/web" "$app/../inbox" "$bin" "$units" "$launchers"
install -m 600 orbit.py chat.py chat.md agent_mcp.py agent_hooks.py sources.py artifacts.py usage.py INTER-LICENSE LUCIDE-LICENSE MARKDOWN-IT-LICENSE "$app/"
install -m 600 web/* "$app/web/"
install -m 700 agents.py "$app/agents.py"
ln -sfn "$app/agents.py" "$bin/orbit-submit"
install -m 700 guard "$app/guard"
ln -sfn "$app/guard" "$bin/orbit-guard"
cat > "$units/orbit.service" <<'UNIT'
[Unit]
Description=Lia local workspace

[Service]
Environment=PATH=%h/.local/bin:/usr/bin
ExecStart=/usr/bin/python3 %h/.local/share/orbit/app/orbit.py
Restart=on-failure
RestartSec=4
MemoryMax=256M
MemorySwapMax=0
NoNewPrivileges=true
PrivateTmp=true
UMask=0077
UNIT
cat > "$bin/orbit" <<'LAUNCH'
#!/bin/bash
set -eu
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
systemctl --user start orbit.service
url=http://127.0.0.1:8765/
curl -fsS --retry-connrefused --retry 3 --retry-delay 1 "$url" >/dev/null
exec xdg-open "$url"
LAUNCH
chmod 700 "$bin/orbit"
ln -sfn "$bin/orbit" "$bin/lia"
ln -sfn "$app/agents.py" "$bin/lia-submit"
ln -sfn "$app/guard" "$bin/lia-guard"
cat > "$launchers/orbit.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=Lia
Comment=Open your local command center
Exec="$bin/lia"
Icon=$app/web/lia.svg
Categories=Development;
Terminal=false
ENTRY
systemctl --user daemon-reload
systemctl --user restart orbit.service
