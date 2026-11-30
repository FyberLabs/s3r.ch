/** Test-only squad server registry reset (not imported by production routes). */
import { squadForumServerRuntimeState } from "./squad-forum-server-runtime-state";

export function resetSquadForumServerCellForTests(): void {
  squadForumServerRuntimeState.identityDigest = null;
  squadForumServerRuntimeState.server = null;
}