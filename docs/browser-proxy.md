# Browser connectivity and proxy setup

## Automatic WebRTC transport

Open s3r.ch normally. The browser uses ICE to prefer a reachable direct
connection and can select an authenticated TURN relay when direct candidates
fail. For an eligible signed-in session, the site's same-origin
`/api/turn/allocate` endpoint supplies the operator's short-lived credentials.
Room meetings use TURN when the room's relay option is enabled.

| Network path | What to allow |
| --- | --- |
| Direct WebRTC and UDP relay | STUN/TURN to the configured relay on UDP 3478. ICE also needs a reachable peer or relay candidate. |
| UDP blocked | TLS to the relay hostname on TCP 443. The browser sends TURN over TLS, and Hypermesh Edge routes the connection by TLS SNI to Coturn. |
| Website and Gun graph | HTTPS to the site on TCP 443, including WebSocket upgrades for `/gun`. The graph can use this connection when WebRTC fails. Room audio and video use WebRTC. |

The browser probes candidate pairs and chooses the reachable route. TURN over
TLS is a different protocol from HTTPS even though both use port 443. A firewall
that allows only inspected HTTP traffic can still reject TURN over TLS. An HTTP
CONNECT proxy can carry it only if the browser uses the tunnel for WebRTC and the
proxy permits the relay hostname and protocol.

## Configure an organization-managed browser proxy

Get the proxy type, host and port or the PAC URL from your network administrator.
For a Hypermesh-managed network, use the forward proxy address provisioned by
your operator. The site address and TURN host serve their own protocols.
Hypermesh Edge's public ingress for this rollout provides TURN and a site
reverse proxy. A browser-wide HTTP or SOCKS service requires a separately
provisioned forward proxy.

- **Chrome**. Search browser settings for “proxy” and choose **Open your computer's
  proxy settings**. Apply the administrator's system settings or managed PAC
  profile. [Chromium proxy support](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md)
- **Edge**. In **Settings → System and performance**, open the computer's proxy
  settings or use the administrator's managed profile.
  [Microsoft Edge proxy support](https://learn.microsoft.com/en-us/deployedge/configure-microsoft-edge-proxy-support)
- **Firefox**. Go to **Settings → General → Network Settings → Settings**.
  Choose **Use system proxy settings**, **Automatic proxy configuration URL**,
  or **Manual proxy configuration**. For manual settings, enter the HTTP
  proxy or the **SOCKS Host** and version specified by your administrator.
  If the operator requires remote DNS resolution with SOCKS v5, use the
  corresponding DNS checkbox.
  [Mozilla connection settings](https://support.mozilla.org/en-US/kb/connection-settings-firefox)
- **Safari on macOS**. Go to **Safari → Settings → Advanced → Proxies → Change
  Settings**, or **System Settings → Network → [connection] → Details →
  Proxies**. Choose the web proxy, secure web proxy, SOCKS proxy or automatic
  proxy configuration supplied by your administrator.
  [Apple proxy settings](https://support.apple.com/guide/mac-help/mchlp2591/mac)
- **Windows**. Go to **Settings → Network & internet → Proxy** for a manual HTTP
  proxy or setup script. For SOCKS, use a browser setting or a managed browser
  PAC policy that supports SOCKS.
  [Windows proxy settings](https://support.microsoft.com/en-us/windows/experience/connectivity-networking/use-a-proxy-server-in-windows)

## Operator configuration and troubleshooting

- Advertise both UDP and TLS from the credential issuer. The existing
  `S3RCH_TURN_URLS` static issuer can use
  `turn:turn.s3r.ch:3478?transport=udp,turns:turn.s3r.ch:443?transport=tcp` for
  the production relay. Use the actual relay hostname for each environment.
  Keep the Coturn shared secret in the existing server secret store and use
  authenticated, expiring allocations. Scope relay access, apply allocation
  quotas, and block relay access to private destinations at the operator boundary.
- Use DNS that leads to the TURN listener, a valid certificate for the relay
  hostname and an Edge TCP listener configured for TLS SNI passthrough. Keep the
  Coturn UDP relay port range reachable on the relay nodes.
  [Hypermesh Edge design](https://github.com/FyberLabs/infra/issues/4821)
- If s3r.ch itself fails to load, check the proxy address or PAC file, DNS,
  and whether HTTPS and WebSocket upgrades to s3r.ch are allowed. An HTTP
  407 response means the configured proxy requires authentication.
- If the feed works but a call fails, confirm the signed-in SEA session and
  room relay setting. Check whether `/api/turn/allocate` succeeds and whether the
  browser's WebRTC diagnostics selected a relay pair. Inspect
  `chrome://webrtc-internals`, `edge://webrtc-internals` or `about:webrtc`
  while reproducing the call. Treat SDP, IP addresses and TURN credentials as
  sensitive when sharing diagnostic excerpts.
- If TCP 443 is reachable but the relay fails, check whether network policy
  permits native TLS to the TURN hostname and whether SNI routes to Coturn.
  Keep certificate verification enabled. Browser HTTP or SOCKS settings do
  not guarantee that WebRTC uses the same path.
