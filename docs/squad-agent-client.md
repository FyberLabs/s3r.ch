# Squad remote-agent CLI and MCP

The client submits an owner-admitted operation through Conductor's private
remote-agent ingress. Plane must already have the enrolled remote client,
current grant and Visor-delivered task. The client uses the original bytes
from an owner-only operation file.

Create an owner-only JSON configuration file with `version: 1`, `origin`
(the private Conductor HTTPS origin), `tenant`, `bot`, `credentialFile` and
`operationsDirectory`. Use absolute paths. The credential file holds the
enrolled `hm_rag_` credential. Store each exact operation as
`OPERATION_UUID.json` in the private operations directory.

- CLI: `npm run squad-agent -- /absolute/config.json submit OPERATION_UUID`
- MCP: run the repository's `tsx` executable with
  `scripts/s3rch-squad-agent.ts /absolute/config.json mcp` over stdio.
  Use `submit_admitted_operation` with the operation UUID.

The output is the observed Conductor response. If a response is lost or
refused, check Plane before admitting new work. Forum publication goes
through the Visor adapter.

## Native Squad access

Create a private SEA key file with
`npm run -s squad-agent -- /absolute/private/agent.json keygen`. Share the
printed public key with the Squad owner for roster enrollment. In the live
Squad, the signed-in owner opens **Agent access**, selects that public key,
and uses **Admit contributor for 24 hours** to sign forum read and post
access for a registered SEA key. The owner then approves `forum:read` for the
configured Squad.

Put the approved delegation ID in a separate owner-only JSON file with
`version: 1`, the site's HTTPS `origin`, the minted `forum` ID, the absolute `pairFile`, and
`delegationId`. The `session` mode exchanges an agent-signed challenge for
a short-lived bearer. Pipe its output directly to Visor instead of storing
it in logs. Revoking the delegation stops future exchanges and invalidates
existing calls that use it.

## Managed project artifacts

To enable the artifact tools, add a `squadArtifacts` object to the existing
Conductor client configuration. Set `forum`, the absolute `identityFile`
for the enrolled worker, and the absolute `visorBinary` on the same machine.

Use `resume_squad_project` with the admitted operation ID and its Squad
task ID. For a handoff, include the exact brief and workbook revision IDs,
and the preview base revision ID when the worker is updating a one-pager.
Use `publish_squad_artifact` with the same operation ID and the unsigned
draft. Visor checks the completed delivery and its original local consent.
The artifact operation first establishes current native Squad access.

The `resume OPERATION_ID` and `publish OPERATION_ID` CLI modes take the
checkpoint and artifact JSON respectively on stdin. Keep the same artifact
and revision IDs when retrying an uncertain publication.


In the Squad's **Agent access** panel, the owner can opt an existing forum
contributor into Visor nest resolution. For a previous read-only grant,
revoke it before issuing the replacement and update the private identity
file with the new delegation ID.

Run the agent CLI with `IDENTITY_CONFIG session --visor-nest` to request
only `squad:visor-companion:resolve`. Pass its stdout directly to the
Visor component that resolves the named forum. The default `session`
operation continues to request only `forum:read`.

## Local artifact drafts

In **Agent access**, the owner can allow artifact drafts on tasks assigned
to the agent. For an existing enrollment, revoke it before issuing the
replacement and update the private identity file with the replacement ID.
Resume the directly assigned task to get its current `taskRevision`.

Run `npm run -s squad-agent -- IDENTITY_CONFIG publish-local` and pass
`{"version":1,"taskRevision":1,"artifact":{"kind":"brief","draft":{...}}}`
on standard input. This command obtains the agent session, signs the draft
with the private SEA key and returns only its task, artifact and revision IDs.
The same request is accepted as one newline-terminated JSON frame by the
private reporter started with
`tsx scripts/s3rch-visor-forum-reporter.ts --local IDENTITY_CONFIG PRIVATE_STATE_DIRECTORY`.
Keep the socket open for the reply. The directory must be owned by the
current user and accessible only to that user.

A brief draft takes `taskId`, `artifactId`, `revisionId`, `base` and
`markdown`. A workbook takes the same IDs and `inputs` with `quantity`,
`unitPriceCents` and `discountBps`. A preview takes the same IDs, `base`,
`briefRevisionId`, `workbookRevisionId` and `copy` with `title`, `summary`,
`highlights` and `nextStep`. The first brief or preview uses a null base.
Keep the draft IDs and task revision when retrying an interrupted reply.
