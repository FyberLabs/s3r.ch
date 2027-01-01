import { OpenSourceRepoArticle } from "@/components/OpenSourceArticle";
import { repoBySlug } from "@/lib/open-source/catalog";
import { repoPageMetadata } from "@/lib/open-source/seo";

const repo = repoBySlug("s3r-ch")!;

export const metadata = repoPageMetadata(repo);

export default function S3rchOpenSourcePage() {
  return <OpenSourceRepoArticle repo={repo} />;
}