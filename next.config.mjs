/** @type {import("next").NextConfig} */
const nextConfig = {
  output: "standalone",
  serverExternalPackages: [
    "gun",
    "gun/sea",
    "gun/sea.js",
    "gun/lib/webrtc",
    "undici",
  ],
  // TypeScript 7 ships the native tsc CLI, not the JS compiler API
  // Next's default typecheck backend still calls. Use the project tsc.
  experimental: {
    useTypeScriptCli: true,
  },
  async rewrites() {
    // Filesystem routes, including the development picker preview, take priority.
    return [{ source: "/views/:id", destination: "/saved-view" }];
  },
  async headers() {
    return [{ source: "/feed-cache/snapshot.json", headers: [
      { key: "Cache-Control", value: "public, max-age=60, s-maxage=60" },
    ] }];
  },
  async redirects() {
    return [
      { source: "/design", destination: "/", permanent: false },
    ];
  },
};

export default nextConfig;
