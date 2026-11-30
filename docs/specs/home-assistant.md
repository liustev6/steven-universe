# Spec: Home Assistant (the home's devices, in their own VM)

**Status: done** (2026-11-30): Home Assistant OS on VM 201 at `ha.lan.liustev6.ca`, Bluetooth passed
through, the first devices in, the agent's user and its token in OpenBao. What builds on it is tracked
where it's built: the agent's Home Assistant tools and confirmations (CP5's later part, starting with
delivering the token to tools-service) in [tools.md](agent-service/tools.md) and
[tracker.md](agent-service/tracker.md); Hey Pi's home controls with them. Related: [boot.md](boot.md),
[secrets-manager.md](secrets-manager.md), [agent-service](agent-service/README.md) (G3, G12),
[voice-path.md](voice-path.md), [flutter_ui.md](flutter_ui.md).

## What it is
**Home Assistant OS** in a VM on pve01: the one place the home's devices (switches, Bluetooth devices,
sensors) are integrated and controlled. Everything else reaches the home through it: the agent's tools
("turn off the kitchen lights") through tools-service, with confirmations for risky actions, and Hey
Pi's home controls. Home Assistant has no voice of its own here: speaking to the house is Hey Pi.

```
you (browser, the HA app)  ─ LAN, or Tailscale away from home ─▶  VM 201  http://ha.lan.liustev6.ca
Hey Pi (the panel) ─▶ pi-server ─▶ agent-service ─▶ tools-service ─(agent user's token)─▶        │
                                                     (the token: OpenBao ─deploy─▶ tools-service) │
                                                                                                  ▼
pve01: MT7927's Bluetooth half (USB 0489:e13a) ──passed through──▶ VM 201: Home Assistant OS (Supervisor, add-ons)
Wi-Fi devices (Kasa switches) ◀── the LAN ──▶ VM 201
```

## As built (2026-11-30)
| | |
|---|---|
| VM | **201 `homeassistant`**: 2 cores, 4 GB, 32 GB on `local-lvm`, UEFI, the guest agent; `onboot=1`, `startup order=5,up=30`; tag `community-script` |
| Network | `vmbr0`, MAC `02:41:DB:7F:D8:77`, **192.168.50.86**; `ha.lan.liustev6.ca` → 192.168.50.86 (Cloudflare's public DNS) |
| Served | **plain HTTP on port 80**, on the LAN (H4) |
| Bluetooth | USB `0489:e13a` (the MT7927's Bluetooth) as the VM's `usb0`; in HA the controller `3C:0A:F3:04:3D:C0`; pve01's `bluetooth` service disabled |
| The agent's access | HA user `agent` (not an administrator, local network only); its long-lived token `tools-service` in OpenBao at `kv/services/tools-service/home_assistant_token` (version 1, 2026-11-30) |

## Devices
| Device | Connects by | Address | In HA | Class (G12) | Notes |
|---|---|---|---|---|---|
| Washroom plug (Kasa HS103 smart plug) | Wi-Fi; TP-Link Smart Home integration (local; newer firmware's KLAP, signed in with the TP-Link account) | 192.168.50.51 (`18:69:45:C8:7A:8B`) | ✅ `switch.bedroom_washroom_plug`, area Bedroom | reversible | its LED switch (`switch.bedroom_washroom_plug_led`) isn't exposed to the tools |
| Bedroom light: SwitchBot Bot on its wall switch (switch mode, with its add-on) | Bluetooth; SwitchBot Bluetooth integration (local) | `EB:6B:01:06:73:7A` | ✅ `switch.bedroom_bed_room_light_switch`, area Bedroom | reversible | heard at −95 dBm at pve01: commands may time out; an ESPHome Bluetooth proxy near it if they do (H5) |
| Kasa smart Wi-Fi switches (4) | Wi-Fi; the same as the plug | not on the main network (2026-11-30) | not yet | reversible | check each one's network in the Kasa app (the router's guest network can't reach HA), then add by IP |
| Aqara FP300 presence sensor | needs **Zigbee** (recommended: every setting; Zigbee2MQTT) or Thread/Matter (few settings; a border router) | — | not yet | read | ships with Thread/Matter firmware; the Aqara app switches it to Zigbee. Needs a radio passed to VM 201, like the Bluetooth (a Zigbee stick, e.g. Connect ZBT-2, on a USB extension) |
| Chamberlain (likely myQ, the garage) | Wi-Fi | 192.168.50.10 (`64:52:99:15:F3:F0`) | no | sensitive | myQ blocks Home Assistant (2023); a local controller (ratgdo) would bring it in, and with it the first tool needing a confirmation |

Each device's area is named as you say it ("kitchen", "bedroom"): that's what the agent's tools use.
Every new device: a DHCP reservation for Wi-Fi ones, a row here, its class. A switch or light reaches the
agent's tools by itself, within a minute ([tools.md](agent-service/tools.md) TL18); to keep one away from
them, hide it in HA or give it the label `no_agent`.

## Decisions
| ID | Decision | Why |
|---|---|---|
| H1 | **Home Assistant OS in a VM** (VM 201), not Home Assistant Container in an LXC. | HAOS is the supported install with the Supervisor: add-ons, one-click OS and core updates. Containers lose both. A VM also keeps HA's kernel and USB devices away from pve01's. |
| H2 | **Created by the community-scripts installer** (`vm/haos-vm.sh`), downloaded and read first, run in its *Advanced* mode: VM ID **201** (VMs from 200; its default would have been 111), the stable channel, bridge `vmbr0`. Its anonymous install report can be turned off (`DIAGNOSTICS=no` in `/usr/local/community-scripts/diagnostics`; it was on when this VM was made). | The standard way onto Proxmox: it fetches the official image from Home Assistant's own release servers and makes the VM HA expects. Read first because it runs as root and fetches its helpers from GitHub at run time, unpinned. |
| H3 | **LAN only.** Reached on the LAN, and from away through Tailscale (pve01's subnet route covers 192.168.50.0/24). Not published through the Cloudflare tunnel, no Nabu Casa. | It controls the house: nothing about it should be reachable from the internet. Tailscale already gives every device of yours the LAN. |
| H4 | **`ha.lan.liustev6.ca`, plain HTTP on port 80**, on the LAN (the A record in Cloudflare's public DNS, as every service's). Unlike the rest of the lab, no certificate. | Simplest on a LAN-only service; away from home Tailscale's tunnel is encrypted. **Known cost:** on the LAN, HA's logins and the agent's token travel unencrypted (tools-service → HA). The way to HTTPS when wanted: the official Let's Encrypt add-on (DNS-01 with the Cloudflare token), HA's `ssl_certificate` / `ssl_key`, as [lxc-setup.md](../lxc-setup.md) does for the containers. |
| H5 | **Bluetooth: the onboard Wi-Fi card's Bluetooth half** (MediaTek MT7927 / Filogic 380; its Bluetooth is USB `0489:e13a`, on the same antennas) **passed to the VM** (`qm set 201 -usb0 host=0489:e13a`); pve01's `bluetooth` service disabled. The Wi-Fi half stays with pve01, unused. HAOS's kernel supports it (2026-11-30). **For range:** ESPHome Bluetooth proxies (ESP32s near the devices). | Uses the hardware already in the box. Proxies are Home Assistant's own answer to range: a radio in the server's corner reaches only nearby devices. |
| H6 | **No backups.** Neither HA's own nor Proxmox's of VM 201. Losing the VM means installing it again and re-adding the devices. | Its configuration is small and re-doable; the devices are listed here. A choice to revisit when there's more in it worth keeping. |
| H7 | **Accounts: you are the owner; the agent has its own user** (`agent`: not an administrator, local network only) with a long-lived token. The token is a managed secret in **OpenBao**, delivered to tools-service's credentials by the deployer, and leaves the lab only through the gateway's real-credential path (G3): never into a sandbox. Each HA action the tools expose is classified for confirmation (G12). HA has no per-device permissions: what the agent can do is what tools-service exposes, and G12. | A separate user means its actions show as its own in HA's logbook, it can't change HA's settings, and its token can be revoked alone. The token follows every other service secret's path. |
| H8 | **No voice assistant in Home Assistant** (no Assist pipeline, Wyoming or voice satellites): speaking to the house goes through **Hey Pi** (pi-server's voice turn, speech-service, agent-service), whose agent calls HA through its tools. | One voice path, already built and tuned ([voice-path.md](voice-path.md)), with the agent's reasoning and confirmations in front of the devices. |
| H9 | **Boot: starts with pve01, after the sandbox worker** (`onboot=1`, `startup order=5,up=30`), before cloudflared. Nothing depends on it at boot. | It's a leaf: the agent's tools fail gracefully while it's starting, like any tool whose service is down. |

## Checkpoints
| CP | What | Status |
|---|---|---|
| HA1 | **The VM**: the installer (H2), onboarding (owner account, home location, units), the boot order (H9), in [boot.md](boot.md) | ✅ 2026-11-30 |
| HA2 | **Bluetooth** (H5): pve01's `bluetooth` service off, the adapter passed through, HA's Bluetooth integration | ✅ 2026-11-30: HAOS sees the controller and nearby devices (a SwitchBot among them) |
| HA3 | **Name** (H4): `ha.lan.liustev6.ca`, from the LAN and over Tailscale | ✅ 2026-11-30 |
| HA4 | **The first devices**: integrations, areas named as you say them; the rest join as they're set up ("Devices") | ✅ 2026-11-30: the washroom plug (Kasa) and the bedroom light's SwitchBot |
| HA5 | **The agent's access** (H7): the `agent` user and its token in OpenBao | ✅ 2026-11-30. Delivering it to tools-service (its manifest, the OpenTofu read policy) is the first step of CP5's Home Assistant part ([tools.md](agent-service/tools.md)) |
| HA6 | ~~Hey Pi's home controls~~ | moved: with CP5's Home Assistant part ([tracker.md](agent-service/tracker.md)) |

## Operating it
- **Updates:** HA's own (OS, core, add-ons) from its Settings › Updates, by hand, after reading the
  release notes; nothing auto-updates.
- **Checks:** `curl -s -o /dev/null -w "%{http_code}\n" http://ha.lan.liustev6.ca/manifest.json` → 200.
  Once tools-service has the token, its health shows Home Assistant too.
- **After a pve01 boot:** nothing to do for HA ([boot.md](boot.md)); OpenBao's unseal only matters
  for deploying tools-service's token.
- **The token:** rotate by creating a new one as `agent` (Profile › Security), `bao kv put` it, redeploy
  tools-service, then delete the old one in HA.

## Not chosen
| Option | Why not |
|---|---|
| Home Assistant Container in an LXC | no Supervisor: no add-ons, no managed updates |
| Public access (the Cloudflare tunnel, Nabu Casa) | controlling the house stays on the LAN; Tailscale covers away from home |
| Backups (HA's, or Proxmox's of VM 201) | not wanted for now (H6) |
| HA's own voice (Assist, Wyoming, voice satellites) | Hey Pi is the voice path (H8) |
| The agent using your owner account's token | its actions would be indistinguishable from yours and it could change HA itself (H7) |
