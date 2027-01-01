import { OpenSourceIndexArticle } from "@/components/OpenSourceArticle";
import { OPEN_SOURCE_INTRO, OPEN_SOURCE_REPOS } from "@/lib/open-source/catalog";
import { openSourceIndexMetadata } from "@/lib/open-source/seo";

export const metadata = openSourceIndexMetadata();

export default function OpenSourceIndexPage() {
  return <OpenSourceIndexArticle intro={OPEN_SOURCE_INTRO} repos={OPEN_SOURCE_REPOS} />;
}