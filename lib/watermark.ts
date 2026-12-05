import "server-only";
import path from "node:path";
import { storage } from "@/lib/storage";

/** Bundled font (SIL Open Font License) so text renders the same on every server. */
const FONT_FILE = path.join(process.cwd(), "assets", "fonts", "NotoSans-Regular.ttf");

export interface StudioMark {
  name: string;
  website: string | null;
  logoUrl: string | null;
}

const logoCache = new Map<string, Promise<Buffer | null>>();

async function loadLogo(url: string): Promise<Buffer | null> {
  const local = /^\/api\/local-media\/file\/(.+)$/.exec(url);
  if (local) return (await storage()).getObject(decodeURIComponent(local[1]!));
  if (!/^https:\/\//.test(url)) return null;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

function cachedLogo(url: string | null): Promise<Buffer | null> {
  if (!url) return Promise.resolve(null);
  let p = logoCache.get(url);
  if (!p) {
    p = loadLogo(url).catch(() => null);
    logoCache.set(url, p);
    if (logoCache.size > 200) logoCache.delete(logoCache.keys().next().value!);
  }
  return p;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function displayHost(url: string): string {
  try {
    const u = new URL(url);
    return (u.host + (u.pathname === "/" ? "" : u.pathname)).replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Stamps the studio's logo, name and website on a full-resolution photo (bottom-right,
 * on a soft translucent pill so it reads on any background). EXIF orientation is applied and
 * metadata (incl. GPS) is stripped. Returns a high-quality JPEG.
 */
export async function watermarkPhoto(input: Buffer, mark: StudioMark): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const base = sharp(input, { failOn: "error" }).rotate();
  const { data: oriented, info } = await base.jpeg({ quality: 100 }).toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const short = Math.min(W, H);

  // Target text block height ≈ 4.2% of the short side (two lines when a website is set).
  const lineH = Math.max(14, Math.round(short * (mark.website ? 0.021 : 0.026)));
  const markup =
    `<span foreground="white"><b>${esc(mark.name.slice(0, 60))}</b>` +
    (mark.website ? `\n<span size="80%" foreground="#ffffffd9">${esc(displayHost(mark.website).slice(0, 60))}</span>` : "") +
    `</span>`;
  const textImg = await sharp({
    text: { text: markup, font: "Noto Sans", fontfile: FONT_FILE, rgba: true, dpi: 300, align: "left", spacing: 0 },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  const blockH = lineH * (mark.website ? 2.15 : 1.25);
  const scale = blockH / textImg.info.height;
  let textW = Math.max(1, Math.round(textImg.info.width * scale));
  let textH = Math.max(1, Math.round(textImg.info.height * scale));
  const maxTextW = Math.round(W * 0.42);
  if (textW > maxTextW) {
    textH = Math.max(1, Math.round((textH * maxTextW) / textW));
    textW = maxTextW;
  }
  const text = await sharp(textImg.data).resize(textW, textH, { fit: "fill" }).png().toBuffer();

  const logoRaw = await cachedLogo(mark.logoUrl);
  const logoSize = Math.round(textH * 1.05);
  let logo: Buffer | null = null;
  if (logoRaw) {
    const r = Math.round(logoSize * 0.22);
    const mask = Buffer.from(`<svg width="${logoSize}" height="${logoSize}"><rect width="${logoSize}" height="${logoSize}" rx="${r}" ry="${r}"/></svg>`);
    logo = await sharp(logoRaw)
      .resize(logoSize, logoSize, { fit: "cover" })
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer()
      .catch(() => null);
  }

  const pad = Math.round(lineH * 0.6);
  const gap = logo ? Math.round(lineH * 0.55) : 0;
  const pillW = pad * 2 + (logo ? logoSize + gap : 0) + textW;
  const pillH = pad * 2 + Math.max(textH, logo ? logoSize : 0);
  const radius = Math.round(pillH * 0.3);
  const pill = Buffer.from(
    `<svg width="${pillW}" height="${pillH}"><rect width="${pillW}" height="${pillH}" rx="${radius}" ry="${radius}" fill="black" fill-opacity="0.38"/></svg>`,
  );
  const layers: { input: Buffer; left: number; top: number }[] = [];
  if (logo) layers.push({ input: logo, left: pad, top: Math.round((pillH - logoSize) / 2) });
  layers.push({ input: text, left: pad + (logo ? logoSize + gap : 0), top: Math.round((pillH - textH) / 2) });
  const badge = await sharp(pill).composite(layers).png().toBuffer();

  const margin = Math.round(short * 0.03);
  const left = Math.max(0, W - pillW - margin);
  const top = Math.max(0, H - pillH - margin);
  return sharp(oriented)
    .composite([{ input: badge, left, top }])
    .jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: "4:4:4" })
    .toBuffer();
}
