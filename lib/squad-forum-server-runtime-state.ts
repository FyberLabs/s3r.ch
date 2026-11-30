export type SquadServerRuntimeState = {
  identityDigest: string | null;
  server: unknown;
};

export const squadForumServerRuntimeState: SquadServerRuntimeState = {
  identityDigest: null,
  server: null,
};