# Browser network history

[HM-044](https://github.com/hyperme-sh/docs/blob/main/design/network-genesis-and-peering.md)
uses an IndexedDB floor per NetworkId. Replay verified records in sequence
from genesis. A matching replay below the head is stale. A missing predecessor
requires fetching history. Conflicting records at any observed sequence freeze
that network across tabs and restarts. A higher sequence cannot clear a freeze.

Only verified history may update this store. The floor alone cannot authorize
peering. Browser sync remains unchanged pending the canonical verifier in
[SociACL #279](https://github.com/FyberLabs/SociACL/issues/279).
