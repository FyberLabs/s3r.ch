import { admitForumOwners, configuredAdmissions, configuredForumBlobClient, initializeForumStore } from "../lib/forum-blob";

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--admit-owners")) {
    throw new Error("Usage: node init-forum-store.cjs [--admit-owners]");
  }
  const client = configuredForumBlobClient();
  try {
    const owners = configuredAdmissions();
    if (args.length) admitForumOwners(client, owners);
    else initializeForumStore(client, owners);
  } finally {
    await client.close?.();
  }
}

main().catch(() => {
  console.error("Forum store operation did not confirm success. Inspect the destination before retrying.");
  process.exitCode = 1;
});
