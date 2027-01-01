import appPackage from "../package.json";
import { buildRevision } from "../lib/build-revision";
import { SISTER_SITES } from "@/lib/seo/sister-sites";

export function SiteFooter() {
  const revision = buildRevision();
  return (
    <footer className="mt-20 border-t border-rule py-10 text-center text-sm text-ink-muted">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Related sites</p>
      <p className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        {SISTER_SITES.map((site) => (
          <a
            key={site.href}
            href={site.href}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-ink"
          >
            {site.name}
          </a>
        ))}
        <a
          href="https://github.com/s3r-ch"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-ink"
        >
          GitHub
        </a>
      </p>
      <p className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <a href="/open-source" className="hover:text-ink">
          Open source
        </a>
        <a href="/privacy" className="underline hover:text-ink">
          Privacy Policy
        </a>
        <a href="/terms" className="underline hover:text-ink">
          Terms of Use
        </a>
        <a href="/features/security" className="underline hover:text-ink">
          Security
        </a>
        <a href="mailto:legal@s3r.ch" className="underline hover:text-ink">
          Contact
        </a>
      </p>
      <p className="mt-2">
        Version {appPackage.version}
        {revision && ` · Build ${revision.slice(0, 12)}`}
      </p>
    </footer>
  );
}