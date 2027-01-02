export type SisterSite = {
  href: string;
  name: string;
  copy: string;
  host: string;
};

/** Sister properties; omits s3r.ch because this build is s3r.ch. */
export const SISTER_SITES: readonly SisterSite[] = [
  {
    href: "https://fyberlabs.com",
    name: "Fyber Labs",
    copy: "Hardware, software, kits, and consulting.",
    host: "fyberlabs.com",
  },
  {
    href: "https://hyperme.sh",
    name: "Hypermesh",
    copy: "Model and inference hardware rental.",
    host: "hyperme.sh",
  },
  {
    href: "https://brewnix.com",
    name: "Brewnix",
    copy: "Host OS and local site stack for operators and site owners.",
    host: "brewnix.com",
  },
] as const;