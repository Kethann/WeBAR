/** Android App Links verification for album & gallery links. */
export const dynamic = "force-static";

export function GET() {
  const pkg = process.env.ANDROID_PACKAGE || "app.arliving.viewer";
  const certs = (process.env.ANDROID_SHA256_CERT ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const body = certs.length
    ? [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: certs } }]
    : [];
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
