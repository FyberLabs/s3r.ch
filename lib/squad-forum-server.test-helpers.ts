/** Test-only squad server registry reset (not imported by production routes). */
import { __resetSquadForumServerHarnessCell } from "./squad-forum-server";

export function resetSquadForumServerCellForTests(): void {
  __resetSquadForumServerHarnessCell();
}