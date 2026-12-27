import { defineConfig, loadEnv } from "vite";
import { fileURLToPath } from "node:url";

// Retain existing public build inputs. Never serialize the build environment.
const settings = [
  "APP_BUILD_REVISION",
  "NEXT_PUBLIC_CONTACTS_URL",
  "NEXT_PUBLIC_CONVERSATION_URL",
  "NEXT_PUBLIC_DEVICE_URL",
  "NEXT_PUBLIC_FEED_MEDIA_URL",
  "NEXT_PUBLIC_FORUMS_URL",
  "NEXT_PUBLIC_SQUAD_STATEMENTS_URL",
  "NEXT_PUBLIC_GRANTS_URL",
  "NEXT_PUBLIC_INGEST_URL",
  "NEXT_PUBLIC_LINKED_URL",
  "NEXT_PUBLIC_LIVE_URL",
  "NEXT_PUBLIC_MEDIA_TENANT_ID",
  "NEXT_PUBLIC_MEDIA_URL",
  "NEXT_PUBLIC_OIDC_ISSUER",
  "NEXT_PUBLIC_SEA_AUTH_ORIGIN",
  "NEXT_PUBLIC_SEED_PEER_URL",
  "NEXT_PUBLIC_TURN_URL",
  "NEXT_PUBLIC_VAULT_URL",
  "NEXT_PUBLIC_WC_PROJECT_ID"
];
export default defineConfig(({ mode }) => {
  const publicSettings = loadEnv(mode, process.cwd(), ["NEXT_PUBLIC_", "APP_BUILD_REVISION"]);
  return {
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  define: {
    "process.env": "{}",
    ...Object.fromEntries(settings.map(key => ["process.env." + key, JSON.stringify(publicSettings[key] ?? "")])),
  },
  build: {
    target: "es2022",
    rolldownOptions: {
      input: { index: "index.html", squad: "lib/squad-operations.ts" },
      preserveEntrySignatures: "strict",
      output: {
        entryFileNames: chunk => chunk.name === "squad" ? "squad-operations.js" : "assets/[name]-[hash].js",
      },
    },
  },
  };
});
