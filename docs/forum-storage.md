# Forum storage

Static client architecture and control-plane boundaries:
[static client](features/static-client.md). Account sign-in: [oauth-idp.md](oauth-idp.md).

Store forum objects on the encrypted graph. Check the principal and its current grant before reading or writing. A bootstrap peer relays graph data and cannot confer forum membership. If authorization is unavailable, leave protected content unavailable.
