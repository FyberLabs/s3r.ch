# Identity storage

The target for [#920](https://github.com/FyberLabs/s3r.ch/issues/920) is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

Keep SEA private material in the browser. A linked wallet or provider is a credential for a principal. Only publish a claim when its owner chooses to share it. Never issue a website session cookie or store a provider secret in browser configuration.
