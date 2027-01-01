import { OpenSourceRepoArticle } from "@/components/OpenSourceArticle";
import { repoBySlug } from "@/lib/open-source/catalog";
import { repoPageMetadata } from "@/lib/open-source/seo";

const repo = repoBySlug("s3rch-copilot")!;

export const metadata = repoPageMetadata(repo);

export default function S3rchCopilotOpenSourcePage() {
  return <OpenSourceRepoArticle repo={repo} />;
}