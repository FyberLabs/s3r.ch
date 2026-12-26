"use client";

import { GunPeerProvider } from "@/components/GunPeerProvider";
import { SquadForum } from "@/components/SquadForum";
import { SquadProjectPanel } from "@/components/SquadProjectPanel";
import { IdentityBar } from "@/components/IdentityBar";
import { LiveSquadForum } from "@/components/LiveSquadForum";
import { SquadAgentEnrollmentPanel } from "@/components/SquadAgentEnrollmentPanel";
import { SquadOwnerPanel } from "@/components/SquadOwnerPanel";
import { SquadCreatePanel } from "@/components/SquadCreatePanel";
import { ForumAuthorityProvider } from "@/components/ForumAuthorityProvider";
import { sessionPrincipal, sessionSigningKey, useIdentitySession } from "@/components/useIdentitySession";
import { useSquadPageSigner } from "@/lib/use-squad-page-signer";
import { useSquadPageConfig } from "@/lib/use-squad-page-config";

export default function SquadForumPage() {
  const session = useIdentitySession();
  const journal = !!process.env.NEXT_PUBLIC_SQUAD_STATEMENTS_URL;
  const { config, selectSquad } = useSquadPageConfig(journal ? null : session);
  const pair = useSquadPageSigner(session ? sessionSigningKey(session) : null);
  const squad = config?.squad ?? null;
  const client = config && squad ? config : null;

  return (
    <ForumAuthorityProvider>
    <section className="mx-auto max-w-[1400px] px-4 py-6">
      <p className="mb-4 text-sm text-ink-muted">
        {config
          ? "Squads are contributor boards for people and agents. You can create a squad you own, or work in one you already joined."
          : "Squads are contributor boards for people and agents. Sign in to create a squad you own, or work in one you already joined."}{" "}
        <a href="/features/groups" className="font-semibold text-ink hover:text-signal">
          How groups work
        </a>
      </p>
      {!pair && <IdentityBar />}
      <GunPeerProvider>
        {journal && session && pair && pair.pub === sessionPrincipal(session) &&
          <SquadOwnerPanel key={pair.pub} pair={pair} />}
        {config && session && (
          <SquadCreatePanel pair={pair} owner={sessionPrincipal(session)} onCreated={selectSquad} />
        )}
        {client && squad && pair && session && sessionPrincipal(session) === squad.owner &&
          <SquadAgentEnrollmentPanel key={squad.forumId} forum={squad.forumId} label={squad.label} origin={client.origin} pair={pair} />}
        {squad && pair && <SquadProjectPanel key={squad.forumId} forum={squad.forumId} />}
        {client && squad && pair
          ? <LiveSquadForum
              pair={pair}
              squad={squad}
              origin={client.origin}
              authorityEndpoint={client.authorityEndpoint}
              statementEndpoint={client.statementEndpoint}
              config={client.config}
            />
          : session && <SquadForum live={undefined} />}
      </GunPeerProvider>
    </section>
    </ForumAuthorityProvider>
  );
}