// Next owns web startup. The identity probe runs in its own worker.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { readWalletJournalKey } = await import("./lib/identity/wallet-journal-key");
    await readWalletJournalKey(process.env.S3RCH_WALLET_JOURNAL_KEY_FILE);
    const { reportStartupConfiguration } = await import("./lib/startup-configuration");
    if (reportStartupConfiguration()) {
      void import("./lib/acl-statement-source-server")
        .then(({ observeStartupStatementKey }) => observeStartupStatementKey())
        .catch(() => {});
    }
    const { startIdentityMonitor } = await import("./identity-monitor.cjs");
    startIdentityMonitor();
    const { startRoomWebhookWorker } = await import("./lib/room-webhook-server");
    startRoomWebhookWorker();
    const { bootstrapForumOwnerChainFloorStore } = await import("./lib/identity/forum-authority-runtime");
    await bootstrapForumOwnerChainFloorStore();
    const { outboundOwnerStartup } = await import("./lib/outbound-owner-startup");
    const outbound = await outboundOwnerStartup(process.env);
    if (outbound?.invalid.length || outbound?.authorityUnavailable) {
      console.warn(JSON.stringify({ event: "s3rch.startup.outbound_owner", ...outbound }));
    }
  }
}

export async function onRequestError() {
  const { recordError } = await import("./lib/release-telemetry-server");
  recordError("server-error");
}
