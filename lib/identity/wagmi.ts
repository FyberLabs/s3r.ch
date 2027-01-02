import { http, createConfig, type Config, type CreateConnectorFn } from "wagmi";
import { coinbaseWallet, injected, walletConnect } from "wagmi/connectors";
import {
  arbitrum,
  base,
  mainnet,
  optimism,
  polygon,
  sepolia,
} from "wagmi/chains";

const CHAINS = [mainnet, sepolia, base, optimism, arbitrum, polygon] as const;

const TRANSPORTS = {
  [mainnet.id]: http(),
  [sepolia.id]: http(),
  [base.id]: http(),
  [optimism.id]: http(),
  [arbitrum.id]: http(),
  [polygon.id]: http(),
} as const;

/**
 * Reown Cloud / WalletConnect project id from the Next.js public env.
 * Trimmed; empty or unset → null (no WalletConnect). No default id.
 * Injected + Coinbase Smart Wallet stay present either way.
 */
export function walletConnectProjectId(
  raw: string | undefined = process.env.NEXT_PUBLIC_WC_PROJECT_ID,
): string | null {
  const trimmed = raw?.trim() ?? "";
  return trimmed ? trimmed : null;
}

const WALLETCONNECT_METADATA = {
  name: "s3r.ch",
  description: "s3r.ch",
  url: "https://s3r.ch",
  icons: ["https://s3r.ch/brand/apple-touch-icon.png"],
};

/**
 * Passkey / Smart Wallet onramp. Ungated — no Coinbase CDP project id.
 * Smart Wallet only (not the extension EOA). After connect, SIWE is unchanged.
 */
export function coinbaseSmartWalletConnector(): CreateConnectorFn {
  return coinbaseWallet({
    appName: "s3r.ch",
    appLogoUrl: "https://s3r.ch/brand/apple-touch-icon.png",
    preference: { options: "smartWalletOnly" },
  });
}

function walletConnectEnabled(projectId: string | null): boolean {
  return Boolean(projectId && typeof window !== "undefined");
}

/**
 * Injected and Coinbase Smart Wallet are always present. walletConnect is
 * added only when a project id is present and code runs in the browser (never
 * during Vite build, prerender, or other Node entrypoints). No RainbowKit /
 * ConnectKit / CDP Embedded Wallet.
 */
export function identityConnectors(
  projectId: string | null = walletConnectProjectId(),
  options: { allowWalletConnect?: boolean } = {},
): CreateConnectorFn[] {
  const connectors: CreateConnectorFn[] = [
    injected(),
    coinbaseSmartWalletConnector(),
  ];
  const allowWalletConnect = options.allowWalletConnect ?? walletConnectEnabled(projectId);
  if (projectId && allowWalletConnect) {
    connectors.push(
      walletConnect({
        projectId,
        showQrModal: true,
        metadata: WALLETCONNECT_METADATA,
      }),
    );
  }
  return connectors;
}

let wagmiConfigSingleton: Config | undefined;

/** Lazily created so WalletConnect never initializes during build or prerender. */
export function getWagmiConfig(): Config {
  if (!wagmiConfigSingleton) {
    wagmiConfigSingleton = createConfig({
      chains: CHAINS,
      connectors: identityConnectors(),
      ssr: true,
      transports: { ...TRANSPORTS },
    });
  }
  return wagmiConfigSingleton;
}
