import { getAddress, stringToHex } from "viem";
import type { Binding, Identity, Scope } from "sea-device-link";
import { createAuthority } from "acl-sea-device-authority";
import { readBoundedIdentityJson } from "./bounded-json";
import { exact } from "./device-public";
import { getConnection, watchConnection } from "wagmi/actions";
import { wagmiConfig } from "./wagmi";

type Role = "sender" | "receiver";
type Challenge = {
  wallet: string;
  role: Role;
  session: string;
  transcript: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  chainId?: number;
};
type BrowserWallet = {
  request(input: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: () => void): void;
  removeListener?(event: string, listener: () => void): void;
};

function walletTransferMessage(scope: Scope, principal: string, challenge: Challenge) {
  return [
    "Authorize SEA device transfer",
    "Protocol: s3r.ch-device-transfer-wallet-v1",
    "Site: " + scope.sourceOrigin,
    "Destination: " + scope.destinationOrigin,
    "Application: " + scope.application,
    "Tenant: " + scope.tenant,
    "Audience: " + scope.audience,
    "Principal: " + principal,
    "Wallet: " + challenge.wallet,
    ...(challenge.chainId === undefined ? [] : ["Chain ID: " + challenge.chainId]),
    "Role: " + challenge.role,
    "Pairing session: " + challenge.session,
    "Pairing transcript: " + challenge.transcript,
    "Browser challenge: " + challenge.nonce,
    "Issued at: " + challenge.issuedAt,
    "Expires at: " + challenge.expiresAt,
  ].join("\n");
}

async function walletRequest(action: string, signal: AbortSignal, body?: unknown) {
  const response = await fetch("/api/identity/device/wallet-" + action, {
    credentials: "same-origin", mode: "same-origin", cache: "no-store", redirect: "error", signal,
    ...(body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }),
  });
  if (!response.ok || response.redirected) throw Error("Wallet authorization unavailable");
  return await readBoundedIdentityJson(response, body === undefined ? 8192 : 4 * 1024 * 1024, signal);
}

export function createWalletTransferAuthority(scope: Scope, onWalletChange: () => void) {
  const abort = new AbortController();
  let observedProvider: BrowserWallet | undefined;
  const walletEvents = ["accountsChanged", "chainChanged", "disconnect"];
  let proof: { challenge: Challenge; signature: string } | undefined;
  let walletRevision = 0;
  function invalidate() {
    walletRevision++;
    const wasAuthorized = !!proof;
    proof = undefined;
    if (wasAuthorized) onWalletChange();
  }
  function current() {
    return !abort.signal.aborted && !!proof && Date.now() < proof.challenge.expiresAt * 1000;
  }
  function observe(provider?: BrowserWallet) {
    if (provider === observedProvider) return;
    for (const event of walletEvents) observedProvider?.removeListener?.(event, invalidate);
    observedProvider = provider;
    for (const event of walletEvents) provider?.on?.(event, invalidate);
  }
  const stopWatching = watchConnection(wagmiConfig, { onChange: invalidate });
  const authority = createAuthority({
    scope,
    async request(action, request) {
      const held = proof;
      if (!held || !current()) throw Error("Wallet authorization expired");
      const result = await walletRequest(action, abort.signal, {
        nonce: held.challenge.nonce, signature: held.signature, request,
      });
      if (held !== proof || !current()) throw Error("Wallet authorization changed");
      return result;
    },
  });
  return {
    authority,
    current,
    async authorize(role: Role, session: string, identity: Identity, signal: AbortSignal, transcript = "") {
      const linked = AbortSignal.any([abort.signal, signal, AbortSignal.timeout(30000)]);
      const connection = getConnection(wagmiConfig);
      const provider = connection.connector
        ? await connection.connector.getProvider({ chainId: connection.chainId })
        : (window as Window & { ethereum?: BrowserWallet }).ethereum;
      linked.throwIfAborted();
      if (!provider || typeof (provider as BrowserWallet).request !== "function") throw Error("Browser wallet required");
      const walletProvider = provider as BrowserWallet;
      observe(walletProvider);
      const accounts = connection.connector
        ? await connection.connector.getAccounts()
        : await walletProvider.request({ method: "eth_requestAccounts" });
      linked.throwIfAborted();
      if (!Array.isArray(accounts) || typeof accounts[0] !== "string") throw Error("Wallet account required");
      const wallet = getAddress(accounts[0]);
      const revision = walletRevision;
      const connectedChain = connection.chainId;
      const chainId = connectedChain === 8453 || connectedChain === 84532 ? connectedChain : undefined;
      const value: unknown = await walletRequest("challenge", linked, { role, session, transcript, principal: identity.principal, wallet, chainId });
      const fields = "expiresAt issuedAt nonce role session transcript wallet" + (chainId === undefined ? "" : " chainId");
      if (!exact(value, "challenge") || !exact(value.challenge, fields)) throw Error("Invalid challenge");
      const challenge = value.challenge as Challenge;
      const now = Math.floor(Date.now() / 1000);
      if (challenge.wallet !== wallet || challenge.chainId !== chainId || challenge.role !== role || challenge.session !== session || challenge.transcript !== transcript ||
          typeof challenge.nonce !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(challenge.nonce) ||
          !Number.isSafeInteger(challenge.issuedAt) || !Number.isSafeInteger(challenge.expiresAt) ||
          challenge.issuedAt > now || challenge.expiresAt <= now || challenge.expiresAt > challenge.issuedAt + 120) {
        throw Error("Invalid wallet challenge");
      }
      const signature = await walletProvider.request({
        method: "personal_sign", params: [stringToHex(walletTransferMessage(scope, identity.principal, challenge)), wallet],
      });
      linked.throwIfAborted();
      const after = connection.connector
        ? await connection.connector.getAccounts()
        : await walletProvider.request({ method: "eth_accounts" });
      linked.throwIfAborted();
      if (revision !== walletRevision || !Array.isArray(after) || typeof after[0] !== "string" || getAddress(after[0]) !== wallet) throw Error("Wallet account changed");
      if (typeof signature !== "string" || !/^0x(?:[0-9a-fA-F]{2}){1,16384}$/.test(signature)) throw Error("Invalid wallet signature");
      proof = { challenge, signature };
      return structuredClone(proof);
    },
    async verifyReceiver(binding: Binding, text: string, signal: AbortSignal) {
      const held = proof;
      if (!held || !current() || held.challenge.role !== "sender" || !text || text.length > 35000) throw Error("Receiver authorization required");
      const verified: unknown = await walletRequest("peer", AbortSignal.any([abort.signal, signal]), {
        nonce: held.challenge.nonce, request: { binding }, proof: JSON.parse(text),
      });
      if (held !== proof || !current() || !exact(verified, "verified") || verified.verified !== true) throw Error("Receiver authorization refused");
    },
    reset() { proof = undefined; },
    close() {
      abort.abort();
      proof = undefined;
      authority.close();
      stopWatching();
      observe();
    },
  };
}

export function authorizeReceivingWallet(client: ReturnType<typeof createWalletTransferAuthority>, binding: Binding, signal: AbortSignal) {
  return client.authorize("receiver", binding.session, binding.identity, signal, binding.transcript);
}
