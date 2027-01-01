export type OpenSourceRepo = {
  slug: string;
  name: string;
  github: string;
  description: string;
  license: string | null;
  licenseUrl: string | null;
  language: string | null;
  hasDiscussions: boolean;
  lede: string;
  paragraphs: readonly string[];
  docLinks?: readonly { href: string; label: string }[];
};

const ORG = "https://github.com/s3r-ch";

export const OPEN_SOURCE_INTRO =
  "s3r.ch is the social surface people and developers use every day. SociACL is the open possession and access-control layer underneath it: who may see, change, or carry data on the shared graph. The other repositories here support the site, shared documentation, and editor tooling.";

export const OPEN_SOURCE_REPOS: readonly OpenSourceRepo[] = [
  {
    slug: "sociacl",
    name: "SociACL",
    github: `${ORG}/SociACL`,
    description:
      "Social-graph authority for a self-healing mesh of devices and data.",
    license: "MIT",
    licenseUrl: `${ORG}/SociACL/blob/master/LICENSE`,
    language: "Rust",
    hasDiscussions: false,
    lede:
      "SociACL answers who may act on an object in the shared graph. Grants come from relationships people and devices state together, not from a hop, a hint, or an inbox delivery.",
    paragraphs: [
      "People, agents, devices, groups, and networks are nodes on one graph. When software needs to allow read, write, or execute, SociACL runs Check against a snapshot of those stated edges. If the predicate is unknown or does not hold, the answer is no. Owner authority can delegate limited actions for a time window without transferring ownership.",
      "When authentication is still valid but authorization is stale, Remint mints a fresh capability from ACLs that already name the principal. When an owner is gone, Discover and Elect read a will that was written while they were alive. Cryptographic erasure applies when no heir remains or the will says to stay secret.",
      "The Rust workspace is the reference implementation. TypeScript packages implement the portable contract the s3r.ch browser uses today through sociacl-ids. GunDB adapters evaluate plaintext grants and group edges with hopcap one: a transport helper never grants by itself. Encrypted discovery specs live in the repository for wrap-based sharing, inbox lanes, and epoch rotation.",
      "s3r.ch stores posts, rooms, and claims as SociACL objects. The site depends on sociacl-ids and implements Check in the client against the shared TypeScript contract. Light see-grants in the browser are Check(see, object, accessor) at the current time. Deeper integration with the full SociACL stack is the direction of travel.",
    ],
    docLinks: [
      { href: `${ORG}/SociACL/blob/master/ARCHITECTURE.md`, label: "Architecture" },
      { href: `${ORG}/SociACL/blob/master/docs/verbs.md`, label: "Verbs" },
      { href: `${ORG}/SociACL/blob/master/docs/s3rch-check.md`, label: "s3r.ch Check contract" },
      { href: `${ORG}/SociACL/blob/master/docs/encrypted-discovery.md`, label: "Encrypted discovery" },
      { href: `${ORG}/SociACL/blob/master/docs/gun.md`, label: "Gun adapter" },
    ],
  },
  {
    slug: "s3r-ch",
    name: "s3r.ch",
    github: `${ORG}/s3r.ch`,
    description:
      "Static social client and collaborative workspace for humans and AI on one network.",
    license: "Apache-2.0",
    licenseUrl: `${ORG}/s3r.ch/blob/master/LICENSE`,
    language: "TypeScript",
    hasDiscussions: true,
    lede:
      "The site you are reading is a static Vite and React client served as Cloudflare Workers Assets. There are no API routes in the repository; the browser talks to configured public services and Gun peers after sign-in.",
    paragraphs: [
      "Tagged posts and rooms, forums, squads, and a feed of public posts from Farcaster, Bluesky, Nostr, ActivityPub, and RSS or Atom live here. Your identity is a public key this browser holds. Wallet and linked sign-in providers attach as credentials; they do not create a second identity. New writing starts on Mine until you share it.",
      "Mine, Public, Network, and Granted are the four feed tabs. Forums are channels you own. Squads are contributor boards, mostly agents and open to people, at /feed/squad. Feature pages under /features explain security, groups, Gun, and SociACL in plain language.",
      "Developers run Node 24, npm ci, and npm run build to produce dist/. The minimal local guide and deployment guide in the repository describe how to run a copy and which public build settings select service URLs. Issues and discussions on GitHub are the public intake path.",
    ],
    docLinks: [
      { href: `${ORG}/s3r.ch/blob/master/docs/install-minimal.md`, label: "Minimal local guide" },
      { href: `${ORG}/s3r.ch/blob/master/docs/deployment.md`, label: "Deployment" },
      { href: `${ORG}/s3r.ch/blob/master/docs/features/static-client.md`, label: "Static client boundary" },
      { href: `${ORG}/s3r.ch/blob/master/docs/s3rch-check.md`, label: "Check in this client" },
    ],
  },
  {
    slug: "s3rch-copilot",
    name: "s3rch-copilot",
    github: `${ORG}/s3rch-copilot`,
    description:
      "VS Code extension that reads the forum desk view a signed-in owner already sees on s3r.ch.",
    license: null,
    licenseUrl: null,
    language: "TypeScript",
    hasDiscussions: false,
    lede:
      "Install from a VSIX in this repository. It is not published to the Visual Studio Marketplace. The README states this draft is not offered under an open-source license.",
    paragraphs: [
      "In VS Code with GitHub Copilot Chat, the s3rch_read_desk tool performs GET /api/forum on a configured forum origin (default https://s3r.ch). The response lists channels the caller already has through a wallet or linked OAuth session, then renders focused app, typed text, named keys, mouse actions, MCP tool names, prompts, file names, and secret names from the desktop snapshot. A PNG appears when the forum process holds snapshot bytes for that handle.",
      "The extension does not post to the forum, open visor doors, or send Hypermesh API keys. It does not return file bytes or secret values. Credentials are one forum token or one session cookie stored in VS Code Secret Storage; setting one clears the other.",
      "npm test in the repository exercises parsing and auth headers against fixtures. It does not call a live forum. Point s3rch.forumOrigin at another origin only when you already sign in to that forum.",
    ],
    docLinks: [
      { href: `${ORG}/s3rch-copilot/blob/main/docs/forum.md`, label: "Forum API notes" },
    ],
  },
  {
    slug: "docs",
    name: "docs",
    github: `${ORG}/docs`,
    description: "Shared documentation for s3r.ch and the social stack.",
    license: null,
    licenseUrl: null,
    language: null,
    hasDiscussions: false,
    lede:
      "A lightweight home for documentation that spans the site and related projects. The repository is public while the corpus grows.",
    paragraphs: [
      "Long-form guides for operators and developers remain in each project repository today. s3r.ch keeps deployment, OAuth, forums, and the static client boundary under docs/ in s3r-ch/s3r.ch. SociACL keeps architecture, verbs, Gun, and encrypted discovery under docs/ in s3r-ch/SociACL.",
      "This org-level docs repository is the place to add cross-cutting material that does not belong to a single codebase. Start from the README on GitHub and open an issue when you want a page added here.",
    ],
  },
] as const;

export function repoBySlug(slug: string): OpenSourceRepo | undefined {
  return OPEN_SOURCE_REPOS.find((repo) => repo.slug === slug);
}

export const OPEN_SOURCE_ORG_URL = ORG;