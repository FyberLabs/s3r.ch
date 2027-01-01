import { OpenSourceRepoArticle } from "@/components/OpenSourceArticle";
import { repoBySlug } from "@/lib/open-source/catalog";
import { repoPageMetadata } from "@/lib/open-source/seo";

const repo = repoBySlug("docs")!;

export const metadata = repoPageMetadata(repo);

export default function DocsOpenSourcePage() {
  return <OpenSourceRepoArticle repo={repo} />;
}