import type { SquadForumServer } from "./squad-forum-server";

export type SquadServerRuntimeState = {
  identityDigest: string | null;
  server: SquadForumServer | null;
};

export const squadForumServerRuntimeState: SquadServerRuntimeState = {
  identityDigest: null,
  server: null,
};