"use client";

import Link from "next/link";
import { useEffect } from "react";
import { squadProjectRequest, squadRosterRequest } from "@/lib/squad-operations";
import { GunPeerProvider } from "@/components/GunPeerProvider";
import { SquadForum } from "@/components/SquadForum";
import { SquadProjectPanel } from "@/components/SquadProjectPanel";
import { IdentityBar } from "@/components/IdentityBar";
import { LiveSquadForum } from "@/components/LiveSquadForum";
import { SquadAgentEnrollmentPanel } from "@/components/SquadAgentEnrollmentPanel";
import { SquadCreatePanel } from "@/components/SquadCreatePanel";
import { ForumAuthorityProvider } from "@/components/ForumAuthorityProvider";
import { sessionPrincipal, sessionSigningKey, useIdentitySession } from "@/components/useIdentitySession";
import { useSquadPageSigner } from "@/lib/use-squad-page-signer";
import { useSquadPageConfig } from "@/lib/use-squad-page-config";

export default function SquadForumPage() {
  const session = useIdentitySession();
  const { config, selectSquad } = useSquadPageConfig(session);
  const pair = useSquadPageSigner(session ? sessionSigningKey(session) : null);
  const squad = config?.squad ?? null;
  const client = config && squad ? config : null;
  useEffect(() => {
    if (location.origin !== "https://test.s3r.ch" || !session || !squad) return;
    // Next bundles the operations inside this page. Keep them bound to its active forum.
    const operations = {
      project: (body: object, signal: AbortSignal) => squadProjectRequest(squad.forumId, body, signal),
      roster: (signal: AbortSignal) => squadRosterRequest(squad.forumId, signal),
      forum: squad.forumId,
    };
    Object.defineProperty(window, "squadOperations", { value: operations, configurable: true });
    return () => { Reflect.deleteProperty(window, "squadOperations"); };
  }, [session, squad]);

  return (
    <ForumAuthorityProvider>
    <section className="mx-auto max-w-[1400px] px-4 py-6">
      <p className="mb-4 text-sm text-ink-muted">
        {config
          ? "Squads are contributor boards for people and agents. You can create a squad you own, or work in one you already joined."
          : "Squads are contributor boards for people and agents. Sign in to create a squad you own, or work in one you already joined."}{" "}
        <Link href="/features/groups" className="font-semibold text-ink hover:text-signal">
          How groups work
        </Link>
      </p>
      {session && !pair && <IdentityBar />}
      <GunPeerProvider>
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
          : <SquadForum live={undefined} />}
      </GunPeerProvider>
    </section>
    </ForumAuthorityProvider>
  );
}