# Tedcub Remote Access & Mobile Companion Guide (Zero Public IP, Low Power)

> **Scope & Compliance**: This guide shows how to securely access your own self-hosted Tedcub workspace and optional native screen sharing (VNC) on your personal home computer over an encrypted private mesh network. No router port forwarding, no public IP, and no always-on secondary server required. Replace every placeholder (`<...>`) and example subnet (`192.168.1.x`) with your own local values.

## 1. Why This Architecture Works Better

| Approach | Common Friction | This Setup (Tedcub + EasyTier `no_tun`) |
| :--- | :--- | :--- |
| **Dedicated 24/7 Linux box / NAS relay** | Extra 15–45W power draw, fan noise, single point of failure | Runs directly on your main Mac: **~22–24 MB RAM**, **0.0% idle CPU** |
| **Installing heavy plugins on an old router** | 256 MB RAM / tight NVRAM / old kernels risk OOM & drop hardware NAT | Router stays pure routing + 1 static DHCP reservation |
| **Public IP + port forwarding** | Rarely available on residential ISP; exposes port 3789/5900 to scanners | **Zero open public ports** + private secret + Tedcub 6-digit access code |
| **Traditional TUN VPN / paid relay** | Paid bandwidth caps or TUN routing conflicts with local proxy tools | Open-source P2P-first mesh; `no_tun = true` touches zero macOS routes & needs no `sudo` |
| **Mobile SSH terminal** | Cramped screen, hard to monitor multi-agent tasks or approve steps | Chat-native full-screen PWA on phone + optional macOS Screen Sharing (VNC) fallback |

In **Tedcub v0.1.50+**, dynamic Brotli/Gzip API compression, list/detail wire projection, and SQLite closed-segment compaction cut real 155-room `/api/rooms` payloads from **12.51 MB down to 102.9 KB Brotli (-99.2%)**, making 5G cellular loading near-instant.

---

## 2. Step 1 — Pin Your Host's Local LAN IP

1. **Disable Wi-Fi MAC rotation on macOS**: Open **System Settings → Wi-Fi → Details…** on your home network, set **Private Wi-Fi Address** from *Rotating* to **Fixed**, and note your Mac's Wi-Fi MAC address and LAN IP (examples below use `192.168.1.55` on subnet `192.168.1.0/24`).
2. **Add a DHCP reservation on your router**: Open your router admin page (e.g. `http://192.168.1.1`), go to **LAN → DHCP Server → Static IP / Address Reservation**, and bind your Mac's MAC address to `192.168.1.55`.

---

## 3. Step 2 — Configure the Host Computer (macOS)

*(Windows 10/11 hosts can use the exact same `config.toml` with the official EasyTier Windows release.)*

### 3.1 Install EasyTier

Download the matching release from [EasyTier GitHub Releases](https://github.com/EasyTier/EasyTier/releases) (`aarch64-apple-darwin` for Apple Silicon, `x86_64-apple-darwin` for Intel) or install via Homebrew, placing `easytier-core` and `easytier-cli` in `/opt/homebrew/bin/` (or `/usr/local/bin/` on Intel).

### 3.2 Create a Strong Secret & `~/.config/easytier/config.toml`

Generate a random secret first:

```bash
openssl rand -base64 18
mkdir -p ~/.config/easytier
```

Save `~/.config/easytier/config.toml` (replace all placeholders and pick 2 nearby low-latency IP peers from the official EasyTier community peer list, or use your own lightweight relay):

```toml
hostname = "my-mac-home"
ipv4 = "10.126.126.2"
dhcp = false
listeners = [
  "tcp://0.0.0.0:11010",
  "udp://0.0.0.0:11010",
]
rpc_portal = "127.0.0.1:15888"

[network_identity]
network_name = "<your-private-network-name>"
network_secret = "<your-strong-random-secret>"

# Use 2 nearby plain-IP peers (avoids Fake-IP DNS hijacking from local rule proxies)
[[peer]]
uri = "tcp://<public-peer-ip-1>:11010"

[[peer]]
uri = "tcp://<public-peer-ip-2>:11010"

# Export your home LAN subnet so phone uses the exact same URL home & away
[[proxy_network]]
cidr = "192.168.1.0/24"

# Anti-collision alias when a hotel/cafe Wi-Fi also uses 192.168.1.x
[[proxy_network]]
cidr = "192.168.1.55/32"
mapped_cidr = "10.126.1.55/32"

[flags]
mtu = 1280
no_tun = true
latency_first = true
multi_thread = true
data_compress_algo = "Zstd"
enable_kcp_proxy = true
```

Lock down file permissions:

```bash
chmod 600 ~/.config/easytier/config.toml
```

### 3.3 Auto-Start on Login via User LaunchAgent (No `sudo`)

Save `~/Library/LaunchAgents/com.easytier.core.plist` (replace `<your-username>` with `whoami`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.easytier.core</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/easytier-core</string>
    <string>-c</string>
    <string>/Users/<your-username>/.config/easytier/config.toml</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  <string>/Users/<your-username>/.config/easytier/easytier.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/<your-username>/.config/easytier/easytier.err.log</string>
</dict>
</plist>
```

Load and verify:

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.easytier.core.plist
launchctl kickstart -k gui/$(id -u)/com.easytier.core
easytier-cli peer
```

### 3.4 Enable Tedcub LAN Access, AC Sleep Guard & Optional VNC

1. In **Tedcub (`v0.1.50+`) → Settings → LAN & Mobile Access**: toggle **LAN Access** on, note your **6-digit access code**, and set **Prevent Sleep** to **AC Only**.
2. *(Optional full screen control)* Open **macOS System Settings → General → Sharing** and turn on **Screen Sharing** (port `5900`).

---

## 4. Step 3 — Configure Your Phone (iPhone / Android)

Create `easytier-phone.toml` with the **exact same** `network_name`, `network_secret`, and `[[peer]]` entries (note `dhcp = true` and no `no_tun`):

```toml
hostname = "my-phone-remote"
dhcp = true
listeners = [
  "udp://0.0.0.0:11010",
]

[network_identity]
network_name = "<your-private-network-name>"
network_secret = "<your-strong-random-secret>"

[[peer]]
uri = "tcp://<public-peer-ip-1>:11010"

[[peer]]
uri = "tcp://<public-peer-ip-2>:11010"

[flags]
mtu = 1280
latency_first = true
data_compress_algo = "Zstd"
enable_kcp_proxy = true
```

1. Install **EasyTier** (App Store on iOS, official APK on Android) and import `easytier-phone.toml` (via AirDrop / Files import or paste), then switch it on.
2. **Test over 5G right now**: Turn **Wi-Fi OFF** on your phone and open Safari/Chrome to:
   - Primary URL: `http://192.168.1.55:3789`
   - Anti-collision fallback URL: `http://10.126.1.55:3789`
3. Enter your Tedcub **6-digit code** (saved as a 30-day cookie), then tap **Share → Add to Home Screen** for a full-screen PWA.
4. *(Optional desktop view)* Install **RealVNC Viewer**, connect to `192.168.1.55` (or `10.126.1.55`) on port `5900`, and sign in with your macOS account.

---

## 5. Quick Troubleshooting

- **Hotel/cafe Wi-Fi breaks `192.168.1.55:3789`**: The local Wi-Fi also uses `192.168.1.x`. Switch immediately to `http://10.126.1.55:3789` (and `10.126.1.55` in VNC).
- **Phone cannot reach Mac days later**: Check (1) Mac is plugged in and awake, (2) macOS Private Wi-Fi Address is set to **Fixed** so LAN IP did not drift, (3) run `easytier-cli peer` to verify both relays are reachable.
- **High latency when local proxy is in Global mode**: Switch your Mac proxy back to rule-based mode or add both EasyTier peer IPs to the direct bypass list.
- **Phone VPN coexistence**: Mobile OSes allow one active VPN profile at a time. Keeping EasyTier on only routes your private home CIDR (`192.168.1.0/24` and `10.126.1.55/32`); normal internet traffic stays direct on cellular.
