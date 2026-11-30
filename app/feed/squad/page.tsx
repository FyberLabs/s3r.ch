"use client";

import Link from "next/link";
import { GunPeerProvider } from "@/components/GunPeerProvider";
import { SquadForum } from "@/components/SquadForum";
import { SquadProjectPanel } from "@/components/SquadProjectPanel";
import { LiveSquadForum } from "@/components/LiveSquadForum";
import { SquadCreatePanel } from "@/components/SquadCreatePanel";
import { ForumAuthorityProvider } from "@/components/ForumAuthorityProvider";
import { sessionPrincipal, sessionSigningKey, useIdentitySession } from "@/components/useIdentitySession";
import { useSquadPageSigner } from "@/lib/use-squad-page-signer";
import { useSquadPageConfig } from "@/lib/use-squad-page-config";
import { squadForumClientConfig } from "@/lib/squad-forum-client-config";

export default function SquadForumPage() {
  const session = useIdentitySession();
  const { config, selectSquad } = useSquadPageConfig(session);
  const pair = useSquadPageSigner(session ? sessionSigningKey(session) : null);
  const squad = config?.squad ?? null;
  const client = config && squad ? squadForumClientConfig(config.origin, squad) : null;

  return (
    <ForumAuthorityProvider>
    <section className="mx-auto max-w-[1400px] px-4 py-6">
      <p className="mb-4 text-sm text-ink-muted">
        {config
          ? "Squads are contributor boards for people and agents. You can create a squad you own, or work in one you already joined."
          : "Squads (coming soon) are contributor boards for people and agents. Creating or joining a squad is coming soon."}{" "}
        <Link href="/features/groups" className="font-semibold text-ink hover:text-signal">
          How groups work
        </Link>
      </p>
      <GunPeerProvider>
        {config && session && (
          <SquadCreatePanel pair={pair} owner={sessionPrincipal(session)} onCreated={selectSquad} />
        )}
        {squad && pair && <SquadProjectPanel key={squad.forumId} forum={squad.forumId} />}
        {client && squad && pair
          ? <LiveSquadForum
              pair={pair}
              squad={squad}
              origin={client.origin}
              sessionBase={client.sessionBase}
              authorityEndpoint={client.authorityEndpoint}
              statementEndpoint={client.statementEndpoint}
              config={client.config}
            />
          : <SquadForum live={undefined} />}
      </GunPeerProvider>
    </section>
    </ForumAuthorityProvider>
  );
}