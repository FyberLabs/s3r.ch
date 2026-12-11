import type { Metadata } from "next";
import { FeatureArticle, FeatureSection } from "@/components/FeatureArticle";

export const metadata: Metadata = {
  title: "Security — s3r.ch",
  description:
    "How s3r.ch protects your identity and your posts: P-384 signatures, keys you hold, revocable see-grants, and a private channel for vulnerability reports.",
};

export default function SecurityFeaturePage() {
  return (
    <FeatureArticle
      title="Security"
      lede="Your identity is a key you hold. Everything your key signs on s3r.ch uses P-384 signatures, and you decide who can see what, for how long."
      actions={[
        { href: "/features/sociacl", label: "How SociACL works" },
        {
          href: "https://github.com/FyberLabs/s3r.ch/blob/master/SECURITY.md",
          label: "Report a vulnerability",
          tone: "secondary",
        },
      ]}
    >
      <FeatureSection title="P-384 signatures">
        <p>
          s3r.ch signs with ES384, which is ECDSA on the NIST P-384 curve with
          SHA-384. Your SociACL identity, your see-grants, and forum records
          are signed with ES384.
        </p>
        <p>
          When you link a Microsoft, GitHub, Google, or other OIDC sign-in,
          s3r.ch accepts the provider&apos;s signed token and links it to your
          key as a credential.
        </p>
      </FeatureSection>

      <FeatureSection title="Signed identities you hold">
        <p>
          After you sign in, your browser holds your public key, and that key is
          your identity. A wallet or a directory sign-in is a linked credential,
          not a second identity. A paper backup or a device passkey can recover
          the same key, so losing one device does not lose the account.
        </p>
        <p>
          The private key stays in your browser. It is not stored on the s3r.ch
          server.
        </p>
      </FeatureSection>

      <FeatureSection title="Access you grant, and can revoke">
        <p>
          Posts, rooms, and claims start on Mine. A see-grant lets one address
          read something of yours for a time window you set. When the window
          ends, or when you revoke the grant, access ends. A grant is not a
          share, so granting see never publishes anything to everyone.
        </p>
        <p>
          Forum records and grants are signed by the key that made them, and
          readers check the signature and the grant before they show them.
        </p>
      </FeatureSection>

      <FeatureSection title="Built for organizations">
        <p>
          Run your own copy of s3r.ch and sign your people in through your OIDC
          directory. The{" "}
          <a
            href="https://github.com/FyberLabs/s3r.ch/blob/master/docs/deployment.md"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-ink hover:text-signal"
          >
            deployment guide
          </a>{" "}
          covers a single node, a production node, and an enterprise setup with
          directory sign-in, an edge in front of the app, health checks, and
          backups. The code is open source, so your security team can read it.
        </p>
      </FeatureSection>

      <FeatureSection title="How we keep the software safe">
        <p>
          Every pull request goes through dependency review, dependencies are
          updated weekly, and security updates are turned on for the repository.
          A full test suite runs on each change before it ships. Every change is
          also scanned with CodeQL and SonarCloud static analysis.
        </p>
      </FeatureSection>

      <FeatureSection title="Report a vulnerability">
        <p>
          Email{" "}
          <a
            href="mailto:github@fyberlabs.com"
            className="font-semibold text-ink hover:text-signal"
          >
            github@fyberlabs.com
          </a>{" "}
          with what you found and how to reproduce it. Please do not file it as
          a public issue, and leave signatures, private keys, session cookies,
          and personal data out of the report. The full policy is in{" "}
          <a
            href="https://github.com/FyberLabs/s3r.ch/blob/master/SECURITY.md"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-ink hover:text-signal"
          >
            SECURITY.md
          </a>
          .
        </p>
      </FeatureSection>
    </FeatureArticle>
  );
}
