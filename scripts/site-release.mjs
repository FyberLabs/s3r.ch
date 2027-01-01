import { isEntrypoint, runPromotionCommand } from './site-promotion.mjs';

if (isEntrypoint(import.meta.url)) {
  await runPromotionCommand({
  repository: "s3r-ch/s3r.ch",
  image: "ghcr.io/s3r-ch/s3r.ch",
  defaultBranch: "master",
  testBranch: "master",
  testWorkflow: "deploy.yml",
  testEvents: ["push", "workflow_dispatch"],
  legacyReleaseSchema: true,
  includeMinor: true,
  testWaitMinutes: 85,
  });
}
