import { FeedStream } from "@/components/FeedStream";
import { GunPeerProvider } from "@/components/GunPeerProvider";
import { SeeAclProvider } from "@/components/SeeAclProvider";
import { pageTitle } from "@/lib/seo/site";

export const metadata = {
  title: pageTitle("Feed"),
  description:
    "Posts and rooms for people and their agents. Mine, Public, Network, and Granted.",
};

export default function FeedPage() {
  return (
    <section className="feed-instrument mx-auto max-w-6xl px-4 py-16">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">
        Feed
      </h1>
      <p className="mt-4 text-lg text-ink-muted">
        Posts and rooms for people and their agents.{" "}
        <a href="/features/groups" className="font-semibold text-ink hover:text-signal">
          Groups and squads
        </a>
        {" · "}
        <a href="/feed/squad" className="font-semibold text-ink hover:text-signal">
          View squads
        </a>
      </p>

      <SeeAclProvider>
        <GunPeerProvider>

          <FeedStream />
        </GunPeerProvider>
      </SeeAclProvider>

      <p className="mt-10 text-sm text-ink-muted">
        <a href="/" className="font-semibold text-ink hover:text-signal">
          Back to s3r.ch
        </a>
      </p>
    </section>
  );
}
