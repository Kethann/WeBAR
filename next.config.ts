import type { NextConfig } from "next";

const r2Host = process.env.NEXT_PUBLIC_R2_PUBLIC_BASE
  ? new URL(process.env.NEXT_PUBLIC_R2_PUBLIC_BASE).hostname
  : undefined;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Docker / VM builds set NEXT_OUTPUT=standalone: a self-contained server (node server.js) with only the files it needs.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // Native binaries and runtime files loaded by path, which file tracing can't see on its own.
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/onnxruntime-node/bin/**/*",
      "./node_modules/@img/**/*",
      "./node_modules/@electric-sql/pglite/dist/**/*",
      "./node_modules/@electric-sql/pglite-pgvector/dist/**/*",
      "./supabase/migrations/*.sql",
      "./supabase/local/*.sql",
    ],
  },
  // Never ship the local test database or downloaded models inside a build: the code reads them by
  // path (process.cwd()), so tracing would otherwise copy a partial, unusable database and 100+ MB of models.
  outputFileTracingExcludes: {
    "/**": ["./.local-data/**/*", "./.models/**/*"],
  },
  // Loaded by Node at runtime (not bundled): PGlite reads its .wasm/.data files from node_modules.
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "onnxruntime-node", "exifr", "postgres", "sharp"],
  images: r2Host ? { remotePatterns: [{ protocol: "https", hostname: r2Host }] } : undefined,
  async headers() {
    return [
      {
        source: "/.well-known/:file*",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
      {
        // Camera + motion sensors are needed by the public viewer and scanner.
        source: "/:path*",
        headers: [
          { key: "Permissions-Policy", value: "camera=(self), gyroscope=(self), accelerometer=(self), xr-spatial-tracking=(self)" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
