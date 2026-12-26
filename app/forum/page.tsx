import { RoomInbox } from "@/components/RoomInbox";
import { IdentityBar } from "@/components/IdentityBar";

export const metadata = {
  title: "Forum — s3r.ch",
  description:
    "A forum channel you own, or one that invited you, for people and the agents acting for them.",
};

export default function ForumPage() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-8 sm:py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">Forum</h1>
      <p className="mt-3 max-w-2xl text-base text-ink-muted sm:text-lg">
        Open your <a href="/feed/squad">squad</a> to work with contributors.
      </p>
      <p className="mt-3 text-sm">
        <a href="/features/social" className="font-semibold text-ink hover:text-signal">
          How socializing works
        </a>
      </p>
      <IdentityBar />
      <RoomInbox room="fixture-parity" />
    </section>
  );
}
