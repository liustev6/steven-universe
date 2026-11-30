# Spec: Home Assistant (the home's devices, in their own VM)

**Status: planned** (spec 2026-11-30; nothing built yet). Related: [boot.md](boot.md),
[secrets-manager.md](secrets-manager.md), [tools.md](agent-service/tools.md) (the agent's Home
Assistant tools, CP5's later part), [agent-service](agent-service/README.md) (G3, G12),
[voice-path.md](voice-path.md), [flutter_ui.md](flutter_ui.md) (Hey Pi's home controls),
[lxc-setup.md](../lxc-setup.md) (names and certificates, the same way).

## What it is
**Home Assistant OS** in a VM on pve01: the one place the home's devices (lights, scenes, Bluetooth
sensors) are integrated and controlled. Everything else reaches the home through it: Hey Pi's home
controls on the panel, and the agent's tools ("turn off the kitchen lights") through tools-service,
with confirmations for risky actions. Home Assistant has no voice of its own here: speaking to the
house is Hey Pi.

```
you (browser, the HA app)  ─ LAN, or Tailscale away from home ─▶  VM 201  https://ha.lan.liustev6.ca:8123
Hey Pi (the panel) ─▶ pi-server ─▶ agent-service ─▶ tools-service ─(agent user's token)─▶      │
                                                     (the token: OpenBao ─deploy─▶ tools-service)│
                                                                                                 ▼
pve01: MT7927's Bluetooth half (USB 0489:e13a) ──passed through──▶ VM 201: Home Assistant OS (Supervisor, add-ons)
```

## Decisions
| ID | Decision | Why |
|---|---|---|
| H1 | **Home Assistant OS in a VM** (VM 201: 2 cores, 4 GB, 32 GB on `local-lvm`, UEFI, the guest agent), not Home Assistant Container in an LXC. | HAOS is the supported install with the Supervisor: add-ons (Let's Encrypt, the editors), one-click OS and core updates. Containers lose both. A VM also keeps HA's kernel and USB devices away from pve01's. |
| H2 | **Created by the community-scripts installer** (`vm/haos-vm.sh`), downloaded and read first, run in its *Advanced* mode: VM ID **201** (VMs from 200; its default would be 111), name `haos`, the stable channel, bridge `vmbr0`. Its anonymous install report off (`DIAGNOSTICS=no` in `/usr/local/community-scripts/diagnostics`). | The standard way onto Proxmox: it fetches the official image from Home Assistant's own release servers and makes the VM HA expects. Reading it first because it runs as root and fetches its helpers from GitHub at run time, unpinned. |
| H3 | **LAN only.** Reached on the LAN, and from away through Tailscale (pve01's subnet route already covers 192.168.50.0/24). Not published through the Cloudflare tunnel, no Nabu Casa. | It controls the house: nothing about it should be reachable from the internet. Tailscale already gives every device of yours the LAN. |
| H4 | **`ha.lan.liustev6.ca`** with a real certificate, the same way as every service: a DHCP reservation, an A record in Cloudflare's public DNS to the LAN address, a Let's Encrypt certificate by DNS-01 with the Cloudflare token. On HAOS the official **Let's Encrypt add-on** does the DNS-01 and renews; HA serves it on 8123 (`http: ssl_certificate`, `ssl_key`). | HTTPS everywhere like the rest of the lab, and the HA app and tools-service verify it like any service. Public DNS with a private address works on the LAN and over Tailscale. |
| H5 | **Bluetooth: the onboard Wi-Fi card's Bluetooth half** (MediaTek MT7927 / Filogic 380; its Bluetooth is USB `0489:e13a`, on the same antennas) **passed to the VM** (`qm set 201 -usb0 host=0489:e13a`). pve01 lets go of it: its `bluetooth` service disabled (it uses none). The Wi-Fi half stays with pve01, unused. **If HAOS's kernel doesn't support the adapter** (the chip is new; pve01's kernel does, HAOS's own may lag): **ESPHome Bluetooth proxies** (ESP32s near the devices), or a well-supported USB dongle. | Uses the hardware already in the box. Proxies are Home Assistant's own recommendation for range anyway: a radio in the server's corner reaches only nearby devices. |
| H6 | **No backups.** Neither HA's own nor Proxmox's of VM 201. Losing the VM means installing it again and re-adding the devices. | Its configuration is small and re-doable; the automations that matter are written down (here and in git, as they come). A choice to revisit when there's more in it worth keeping. |
| H7 | **Accounts: you are the owner; the agent gets its own non-admin user** (`agent`) with a long-lived access token. The token is a managed secret in **OpenBao**, delivered to tools-service's credentials by the deployer, and leaves the lab only through the gateway's real-credential path (G3): never into a sandbox. Each HA action the tools expose is classified for confirmation (G12). | A separate user means its actions show as its own in HA's logbook, it can't change HA's settings, and its token can be revoked alone. The token follows every other service secret's path. |
| H8 | **No voice assistant in Home Assistant** (no Assist pipeline, Wyoming or voice satellites): speaking to the house goes through **Hey Pi** (pi-server's voice turn, speech-service, agent-service), whose agent calls HA through its tools. | One voice path, already built and tuned ([voice-path.md](voice-path.md)), with the agent's reasoning and confirmations in front of the devices. |
| H9 | **Boot: starts with pve01, after the sandbox worker** (`onboot=1`, `--startup order=5,up=30`), before cloudflared. Nothing depends on it at boot. | It's a leaf: the agent's tools fail gracefully while it's starting, like any tool whose service is down. |

## Checkpoints
| CP | What | Done when |
|---|---|---|
| HA1 | **The VM.** The installer (H2), DHCP reservation for its MAC, `qm set 201 --startup order=5,up=30` (H9), onboarding (your owner account, home location, units), the stable channel up to date. In [boot.md](boot.md): the boot sequence, the table and the checks. | `http://<its IP>:8123` answers after a reboot of the VM by itself; VM 201 in boot.md |
| HA2 | **Bluetooth** (H5): pve01's `bluetooth` service off, the adapter passed through, HA's Bluetooth integration set up. If HAOS doesn't see it: the fallback, and H5 updated with what was used. | HA lists the adapter (Settings › System › Hardware) and sees a nearby device advertising |
| HA3 | **Name and certificate** (H4): the A record, the Let's Encrypt add-on (DNS-01, Cloudflare token), HA serving it; the same from a phone over Tailscale away from home. | `curl -s https://ha.lan.liustev6.ca:8123/manifest.json` from the Mac verifies the certificate, on the LAN and over Tailscale |
| HA4 | **Devices**: the integrations for what's in the house, areas named as you say them ("kitchen", "bedroom"), the scenes Hey Pi will show. | Each device works from HA's UI, by area |
| HA5 | **The agent's access** (H7): the `agent` user and its token, the token in OpenBao as tools-service's secret, its policy (OpenTofu) and delivery by the deployer. Unblocks CP5's later part in [tools.md](agent-service/tools.md): the Home Assistant tools and their confirmations. | tools-service's health shows Home Assistant reachable with the token; the token appears in no repo, log or sandbox |
| HA6 | **Hey Pi's home controls**: the panel's light and scene toggles ([flutter_ui.md](flutter_ui.md)) and home-hub's HA states, through pi-server. | Toggling a light on the panel changes it; changing it in HA shows on the panel |

## Operating it
- **Updates:** HA's own (OS, core, add-ons) from its Settings › Updates, by hand, after reading the
  release notes; nothing auto-updates.
- **Checks:** `https://ha.lan.liustev6.ca:8123/manifest.json` answers (HTTP 200); after HA5, tools-service's
  health shows it. To add to the lab's status page (api-service) at HA5.
- **After a pve01 boot:** nothing to do for HA ([boot.md](boot.md)); OpenBao's unseal only matters
  for deploying tools-service's token.

## Not chosen
| Option | Why not |
|---|---|
| Home Assistant Container in an LXC | no Supervisor: no add-ons, no managed updates |
| Public access (the Cloudflare tunnel, Nabu Casa) | controlling the house stays on the LAN; Tailscale covers away from home |
| Backups (HA's, or Proxmox's of VM 201) | not wanted for now (H6) |
| HA's own voice (Assist, Wyoming, voice satellites) | Hey Pi is the voice path (H8) |
| The agent using your owner account's token | its actions would be indistinguishable from yours and it could change HA itself (H7) |
