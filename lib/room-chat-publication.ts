import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { SigningKey } from "./identity/session-keys";
import type { ChatMessage } from "./chat";
import type { RoomChatAdmission } from "./room-chat-admission";
import { admittedRoomTaskPublicationIds, isRoomTaskBody } from "./room-tasks";

/** Call after admission awaits, reading current local rows and publication state.
 * Captured compose-time visibility must not decide an eventual public write. */
export function publishCurrentRoomChat(input: {
  room: string; taskHistory?(): readonly ChatMessage[]; currentRows(): readonly ChatMessage[]; publicRoom(): boolean;
  admission: Pick<RoomChatAdmission, "valid">; publish(row: ChatMessage): void;
}): void {
  if (!input.publicRoom()) return;
  const rows = input.currentRows();
  const tasks = admittedRoomTaskPublicationIds(input.taskHistory?.() ?? rows, input.room, input.admission);
  for (const row of rows) {
    if (row.room !== input.room || (isRoomTaskBody(row.body) && !tasks.has(row.id))) continue;
    if (!input.publicRoom()) return;
    if (input.admission.valid(row)) input.publish(row);
  }
}


/** Mesh presence is not the owner's consent to publish Mine-only messages.
 * Owner consent is held only after this mount's explicit signed share succeeds;
 * a new session/device must confirm again rather than infer consent from peers. */
export function roomChatPublicationAllowed(input: {
  room: string; readerKey: SigningKey | null; now: number;
  graph: Pick<ForumAuthorityGraph, "ownerOf" | "principalForKey">;
  publishedRooms: ReadonlySet<string>; ownerConfirmedShares: ReadonlySet<string>;
}): boolean {
  const principal = input.readerKey && input.graph.principalForKey(input.readerKey, input.now);
  const owner = input.graph.ownerOf(input.room, input.now);
  return !!principal && !!owner && input.publishedRooms.has(input.room) &&
    (owner !== principal || input.ownerConfirmedShares.has(input.room));
}
