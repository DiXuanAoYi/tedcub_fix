# Tedcub 零公网 IP、低功耗免费远程访问与手机控屏教程（主机 + 手机）

> **适用范围与合规说明**：本教程用于在**无公网 IP、不暴露路由器端口、不额外常开 Linux 主机**的前提下，通过点对点加密私有虚拟网合法访问**个人自有电脑上的 Tedcub 工作台**与 macOS 原生屏幕共享（VNC）。文中所有 IP、网络名、密钥与用户名均为脱敏示例，部署时请替换为你的真实局域网网段与随机强密钥。

## 一、为什么推荐这套方案？

| 常见方案 | 主要痛点 | 本方案（Tedcub + EasyTier `no_tun`） |
| :--- | :--- | :--- |
| **另开一台常驻 Linux / NAS 跑穿透** | 多耗 15–45W 电、占空间、备用机关机就断联 | 直接跑在主力 Mac 上：内存实测 **~22–24 MB**、空闲 CPU **0.0%** |
| **老家用路由器硬装重型插件** | 256 MB 内存 + 高水位 NVRAM 易 OOM 断全家网并丢失硬件 NAT 加速 | 路由器保持纯路由，仅加 1 条静态 DHCP IP 绑定 |
| **公网 IP + 端口映射** | 家宽少有公网 IPv4，且直接暴露 3789/5900 端口风险极高 | **零公网端口暴露** + 私有随机密钥 + Tedcub 6 位访问码 + 默认只读权限 |
| **收费内网穿透 / 传统虚拟网卡 VPN** | 限速/按流量收费，或建虚拟网卡改乱系统路由表与本机代理打架 | 开源免费、P2P 打洞优先；`no_tun = true` 不建网卡、不改路由表、免 `sudo` |
| **手机敲 SSH 命令行** | 小屏操作累，看不清多代理进度与任务图 | 手机全屏微信式 Tedcub PWA 主控 + macOS 原生 VNC 控屏兜底 |

在 **Tedcub `v0.1.50+`** 中，服务端内置动态 Brotli/Gzip 压缩、列表/详情投影瘦身与 SQLite 历史封存段自动清理，实测 155 个房间的 `/api/rooms` 首屏响应从 **12.51 MB 直降至 102.9 KB（Brotli，降幅 99.2%）**，配合 EasyTier 的 `Zstd` 压缩与 `KCP` 代理，出门 5G 同样秒开。

---

## 二、第一步：固定主力电脑的局域网 IP

1. **关闭 macOS Wi-Fi 随机 MAC 轮换**：打开 **系统设置 → 无线局域网 → 当前家庭 Wi-Fi「详细信息…」**，将 **专用无线局域网地址** 从「轮换」改为 **固定**，记下 Wi-Fi MAC 地址与当前内网 IP（下文以 `192.168.1.55`、网段 `192.168.1.0/24` 为例，请按自家路由器网段替换）。
2. **在路由器绑定静态 IP**：登录路由器后台（如 `http://192.168.1.1`），进入 **局域网（LAN）→ DHCP 服务器 → 手动指定 IP / 地址保留**，把主力 Mac 的 MAC 地址固定绑定到 `192.168.1.55`。

---

## 三、第二步：配置电脑端（Mac 主机）

*（Windows 10/11 主机可使用完全相同的 `config.toml` 结构搭配 EasyTier Windows 官方版本。）*

### 3.1 安装 EasyTier

从 [EasyTier 官方 GitHub Releases](https://github.com/EasyTier/EasyTier/releases) 下载对应架构包（Apple Silicon 选 `aarch64-apple-darwin`，Intel 选 `x86_64-apple-darwin`）或通过 Homebrew 安装，将 `easytier-core` 与 `easytier-cli` 放入 `/opt/homebrew/bin/`（Intel 为 `/usr/local/bin/`）。

### 3.2 生成强随机密钥并写入 `~/.config/easytier/config.toml`

先生成随机密钥（切勿使用示例弱口令）：

```bash
openssl rand -base64 18
mkdir -p ~/.config/easytier
```

保存 `~/.config/easytier/config.toml`（替换尖括号占位符与自家网段；`[[peer]]` 建议从 EasyTier 官方社区节点列表选 2 个就近低延迟纯 IP 节点，或填自建节点，避免域名被本机规则代理 Fake-IP 劫持）：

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

[[peer]]
uri = "tcp://<public-peer-ip-1>:11010"

[[peer]]
uri = "tcp://<public-peer-ip-2>:11010"

# 导出家庭网段，让手机出门与在家使用同一个内网地址
[[proxy_network]]
cidr = "192.168.1.0/24"

# 防撞网段映射：当外面酒店/咖啡厅 Wi-Fi 也是 192.168.1.x 时改用 10.126.1.55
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

收紧配置权限：

```bash
chmod 600 ~/.config/easytier/config.toml
```

### 3.3 配置 macOS 用户级开机自启（免 `sudo`）

写入 `~/Library/LaunchAgents/com.easytier.core.plist`（将 `<your-username>` 替换为 `whoami` 输出）：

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

加载启动并检查节点在线状态：

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.easytier.core.plist
launchctl kickstart -k gui/$(id -u)/com.easytier.core
easytier-cli peer
```

### 3.4 开启 Tedcub 局域网访问、插电防休眠与可选屏幕共享

1. 打开 **Tedcub（`v0.1.50+`）→ 设置 → 局域网与手机访问**：打开总开关，记下 **6 位访问码**，把防休眠设为 **仅插电时（AC Only）**。
2. *（可选远程控屏）* 打开 **macOS 系统设置 → 通用 → 共享 → 屏幕共享**（端口 `5900`）。

---

## 四、第三步：配置手机端（iPhone / Android）

新建手机配置 `easytier-phone.toml`（`network_name`、`network_secret` 与 `[[peer]]` 必须与电脑端一致；手机端设 `dhcp = true`，不写 `no_tun`）：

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

1. 安装 **EasyTier**（iPhone 通过外区 App Store，Android 通过官方 GitHub Releases APK），通过 AirDrop / 文件导入或复制粘贴导入 `easytier-phone.toml` 并开启开关。
2. **切 5G 现场验收**：关掉手机 Wi-Fi 切纯蜂窝网络，浏览器打开：
   - 首选地址：`http://192.168.1.55:3789`
   - 外出 Wi-Fi 撞网段备用地址：`http://10.126.1.55:3789`
3. 输入 Tedcub **6 位访问码**（30 天免登），点击 Safari 底部 **分享 → 添加到主屏幕** 即可全屏使用。
4. *（可选桌面控屏）* 手机安装 **RealVNC Viewer**，连接 `192.168.1.55`（撞网段填 `10.126.1.55`），端口 `5900`，输入 Mac 账号密码即可操作桌面。

---

## 五、常见问题速查

- **外面咖啡厅/酒店 Wi-Fi 打不开 `192.168.1.55:3789`**：对面路由器也用了 `192.168.1.x` 网段撞车，直接改访问 `http://10.126.1.55:3789`（VNC 同理改填 `10.126.1.55`）。
- **隔几天连不上了**：依次排查 ① Mac 是否拔电合盖休眠；② macOS Wi-Fi 是否忘了把「专用无线局域网地址」改为**固定**导致内网 IP 漂移；③ 跑 `easytier-cli peer` 检查节点是否下线。
- **延迟突然飙升**：检查本机代理是否切到了「全局模式」，切回「规则分流」并把两个 EasyTier 节点 IP 加入直连即可。
- **手机端日常上网是否受影响**：不会。EasyTier 仅接管你家里私网段（`192.168.1.0/24` 与 `10.126.1.55/32`），刷国内应用与网页全部直连不绕路。
