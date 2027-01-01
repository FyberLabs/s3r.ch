import { btnPrimary, btnSecondary } from "@/lib/brand-ui";
import type { OpenSourceRepo } from "@/lib/open-source/catalog";
import { OPEN_SOURCE_ORG_URL } from "@/lib/open-source/catalog";

export function OpenSourceIndexArticle({
  intro,
  repos,
}: {
  intro: string;
  repos: readonly OpenSourceRepo[];
}) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16">
      <p className="text-xs font-medium uppercase tracking-wide text-signal">
        <a href="/" className="hover:text-ink">
          s3r.ch
        </a>
      </p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-ink">Open source</h1>
      <p className="mt-6 text-lg text-ink-muted">{intro}</p>
      <p className="mt-6 text-sm text-ink-muted">
        All public code for this stack lives in the{" "}
        <a href={OPEN_SOURCE_ORG_URL} className="underline hover:text-ink">
          s3r-ch GitHub organization
        </a>
        . Each project below has a page with plain-language notes and links to the repository.
      </p>
      <ul className="mt-12 space-y-8">
        {repos.map((repo) => (
          <li key={repo.slug} className="border-t border-rule pt-8 first:border-t-0 first:pt-0">
            <h2 className="text-2xl font-semibold text-ink">
              <a href={`/open-source/${repo.slug}`} className="hover:text-signal">
                {repo.name}
              </a>
            </h2>
            <p className="mt-2 text-ink-muted">{repo.description}</p>
            <p className="mt-4 flex flex-wrap gap-3 text-sm">
              {repo.license ? (
                <span className="text-ink-muted">License {repo.license}</span>
              ) : (
                <span className="text-ink-muted">See repository for license terms</span>
              )}
              {repo.language ? (
                <span className="text-ink-muted">· {repo.language}</span>
              ) : null}
            </p>
            <p className="mt-4 flex flex-wrap gap-3">
              <a href={`/open-source/${repo.slug}`} className={`inline-flex ${btnPrimary}`}>
                Read overview
              </a>
              <a
                href={repo.github}
                className={`inline-flex ${btnSecondary}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                GitHub
              </a>
            </p>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function OpenSourceRepoArticle({ repo }: { repo: OpenSourceRepo }) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16">
      <p className="text-xs font-medium uppercase tracking-wide text-signal">
        <a href="/open-source" className="hover:text-ink">
          Open source
        </a>
      </p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-ink">{repo.name}</h1>
      <p className="mt-6 text-lg text-ink-muted">{repo.lede}</p>
      <RepoLinks repo={repo} />
      <div className="mt-12 space-y-6 text-sm leading-relaxed text-ink">
        {repo.paragraphs.map((paragraph) => (
          <p key={paragraph.slice(0, 48)}>{paragraph}</p>
        ))}
      </div>
      {repo.docLinks && repo.docLinks.length > 0 ? (
        <section className="mt-12 border-t border-rule pt-10">
          <h2 className="text-xl font-semibold text-ink">Documentation</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm">
            {repo.docLinks.map((link) => (
              <li key={link.href}>
                <a href={link.href} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

function RepoLinks({ repo }: { repo: OpenSourceRepo }) {
  const readme = `${repo.github}#readme`;
  const issues = `${repo.github}/issues`;
  const discussions = `${repo.github}/discussions`;
  return (
    <dl className="mt-8 grid gap-4 rounded-lg border border-rule bg-ground/40 p-5 text-sm sm:grid-cols-2">
      <div>
        <dt className="font-medium text-ink-muted">License</dt>
        <dd className="mt-1 text-ink">
          {repo.license && repo.licenseUrl ? (
            <a href={repo.licenseUrl} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">
              {repo.license}
            </a>
          ) : (
            "See repository README"
          )}
        </dd>
      </div>
      <div>
        <dt className="font-medium text-ink-muted">Primary language</dt>
        <dd className="mt-1 text-ink">{repo.language ?? "Not listed"}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="font-medium text-ink-muted">Repository links</dt>
        <dd className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
          <a href={repo.github} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">
            Source
          </a>
          <a href={readme} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">
            README
          </a>
          <a href={issues} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">
            Issues
          </a>
          {repo.hasDiscussions ? (
            <a href={discussions} className="underline hover:text-ink" target="_blank" rel="noopener noreferrer">
              Discussions
            </a>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}