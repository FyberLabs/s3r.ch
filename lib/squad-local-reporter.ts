import { serviceTarget } from "./spanopticon";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { LOCAL_SQUAD_ARTIFACT_SCOPES } from "./squad-agent-enrollment";
import { openSquadAgentIdentity } from "./squad-agent-identity";
import { parseLocalSquadArtifact } from "./squad-local-artifact";

export function openLocalSquadArtifactPublisher(identityFile: string, send: typeof fetch = fetch, forums = process.env.NEXT_PUBLIC_FORUMS_URL) {
  const identity = openSquadAgentIdentity(identityFile, send);
  return async (value: unknown, stopped: AbortSignal) => {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        !("version" in value) || value.version !== 1 || !("artifact" in value) ||
        !("taskRevision" in value) || typeof value.taskRevision !== "number" ||
        !Number.isSafeInteger(value.taskRevision) || value.taskRevision < 0 || Object.keys(value).length !== 3)
      throw Error("Local Squad publication fields required");
    const artifact = parseLocalSquadArtifact(value.artifact);
    if (!artifact) throw Error("Invalid local Squad artifact");
    const { taskRevision } = value;
    const signal = AbortSignal.any([stopped, AbortSignal.timeout(20_000)]);
    const token = await identity.session(signal, LOCAL_SQUAD_ARTIFACT_SCOPES);
    signal.throwIfAborted();
    const signature = identity.signLocalArtifact(artifact, taskRevision);
    const { forum, origin } = identity;
    const target = serviceTarget("/forums/" + encodeURIComponent(forum) + "/project", {forums});
    if (target.origin === origin) throw Error("External forums service required");
    const response = await send(target.href, {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "local-artifact", forum, taskRevision, artifact, signature }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error("Local Squad publication refused");
    }
    const result = await readBoundedIdentityJson(response, 1024, signal);
    const { taskId, artifactId, revisionId } = artifact.draft;
    if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).length !== 4 ||
        !("version" in result) || result.version !== 1 || !("taskId" in result) || result.taskId !== taskId ||
        !("artifactId" in result) || result.artifactId !== artifactId ||
        !("revisionId" in result) || result.revisionId !== revisionId)
      throw Error("Local Squad publication reply differs");
    return { version: 1 as const, taskId, artifactId, revisionId };
  };
}
