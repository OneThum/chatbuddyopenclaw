# ChatBuddy — iOS Client for OpenClaw

Turn your OpenClaw server into a private, self-hosted AI chat provider on your iPhone.

No VPN.  
No port forwarding.  
Outbound-only secure relay.

---

## What This Skill Does

This skill helps you:

- Install and configure the ChatBuddy OpenClaw plugin
- Pair your iPhone using a one-time QR code
- Diagnose connection issues
- Manage paired devices securely

This skill contains no executable code. The runtime component is the ChatBuddy OpenClaw plugin.

---

## Prerequisites

- OpenClaw running locally
- Node 18+
- ChatBuddy iOS app (Pro required)

---

## Step 1 — Install the Plugin

From your OpenClaw server:

```bash
openclaw plugin install @onethum/openclaw-plugin-chatbuddy
```

This will:

- Enable Chat Completions endpoint
- Generate a gateway auth token
- Register your server with ChatBuddy relay
- Establish secure WebSocket connection

---

## Step 2 — Pair Your iPhone

Run:

```bash
openclaw chatbuddy pair
```

Scan the QR code using ChatBuddy.

Pairing token expires in 10 minutes.

No URLs or tokens need to be copied.

---

## Step 3 — Start Chatting

Open ChatBuddy on your iPhone.  
Select your server.  
Choose an agent.  
Send a message.

Responses stream directly from your self-hosted OpenClaw instance.

---

## Security Model

- Server maintains outbound-only WebSocket
- No inbound ports required
- Pairing requires CLI-generated one-time token
- Devices can be revoked anytime
- No message content stored by relay
- Relay secret stored locally with owner-only permissions

To revoke a device:

```bash
openclaw chatbuddy devices
openclaw chatbuddy revoke "<device name>"
```

---

## Diagnostics

Check status:

```bash
openclaw chatbuddy status
```

If relay disconnected:

```bash
openclaw chatbuddy reconnect
```



If gateway offline:

- Ensure OpenClaw is running locally
- Ensure the local gateway port is reachable (`127.0.0.1:{gatewayPort}`)

---

## Advanced

Regenerate relay secret (forces re-pair):

```bash
openclaw chatbuddy config --regenerate-secret
```

---

## Compatibility

Plugin Version: >= 1.0.0  
OpenClaw Version: >= 1.x

---

## Troubleshooting

Relay not connecting?
- Verify internet access
- Check firewall outbound rules
- Confirm TLS interception/proxy is not blocking WSS

Device not appearing?
- Ensure pairing token not expired
- Re-run `openclaw chatbuddy pair`

---

## How to Audit This Skill

1. This skill contains documentation only — no scripts, no binaries
2. The runtime plugin source is at https://github.com/OneThum/chatbuddyopenclaw
3. Pin plugin versions: `openclaw plugin install @onethum/openclaw-plugin-chatbuddy@1.0.10`
4. Verify installed files: `ls ~/.openclaw/plugins/chatbuddy/`

---

## About ChatBuddy

Homepage: https://chatbuddyai.app/openclaw  
Source Code: https://github.com/OneThum/chatbuddyopenclaw
