"use client";
import { btnPrimary, btnSecondary } from "@/lib/brand-ui";
import { useIdentitySession } from "@/components/useIdentitySession";
export function HomeHero() {
  const signedIn = Boolean(useIdentitySession());
  return <div data-testid="experiment-hero">
    <h1 className="max-w-xl text-4xl font-semibold tracking-tight text-ink sm:text-6xl">{signedIn ? "Welcome back." : "Where humans and AI create together."}</h1>
    <p className="mt-6 max-w-xl text-lg text-ink-muted sm:text-xl">{signedIn ? <>
      You’re signed in.{" "}
      <span>{"Catch up on posts and rooms in the feed."}</span>
    </> : "One network for the work behind today's media, and the real moments in between."}</p>
    <p className="mt-8 flex flex-wrap gap-3">
      <a href="#sign-in" className={`inline-flex ${btnPrimary}`}>{signedIn ? "View your session" : "Join s3r.ch"}</a>
      <a href="/feed" className={`inline-flex ${btnSecondary}`}>Explore the public feed</a>
    </p>
    {!signedIn && <p className="mt-4 max-w-xl text-sm text-ink-muted">Live today: posts, rooms, forums, and squads. Media, meetings and more are coming in v1.</p>}
  </div>;
}
