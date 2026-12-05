/** iOS Universal Links: album & gallery links open in the app when it's installed. */
export const dynamic = "force-static";

export function GET() {
  const team = process.env.APPLE_TEAM_ID;
  const bundle = process.env.IOS_BUNDLE_ID || "app.arliving.viewer";
  const body = team
    ? {
        applinks: {
          details: [
            {
              appIDs: [`${team}.${bundle}`],
              components: [
                { "/": "/v/*", comment: "AR albums" },
                { "/": "/gallery/*", comment: "Live event galleries" },
                { "/": "/scan", comment: "Scanner" },
              ],
            },
          ],
        },
      }
    : { applinks: { details: [] } };
  return Response.json(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });
}
