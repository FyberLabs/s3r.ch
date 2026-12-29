# Connect the static client

The target for [#920](https://github.com/FyberLabs/s3r.ch/issues/920) is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

Sign-in is wallet SIWE and IdP-wrapped PKCE in the browser; see
[oauth-idp.md](oauth-idp.md). The client calls acl-service, storage, plane,
payment-service and events with user tokens. Tenant API keys and signing secrets
stay out of the site. GunDB holds encrypted graph data under SociACL.

Register the public browser client and its exact return URL with the tenant. Configure the public issuer, client ID, service origins and tenant ID at build time. Allow the site origin on the services that accept browser requests. Publish only the generated assets. Keep the bootstrap peer, service credentials, data recovery and token issuance with the network operator.
