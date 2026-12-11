import sharp from "sharp";
import { publishedNews, publicNewsRequest } from "@/server/public/news";
import { safeId } from "@/admin/contracts";
import { widths } from "@/lib/images/manifest.json";

/**
 * Private bucket, public derivative only when referenced by an active publication.
 *
 * `?w=` (one of the site's image widths, see src/lib/images/loader.ts) returns it
 * resized to that width as a compact WebP, so pages never need Vercel's Image
 * Optimization. Responses are cached by the CDN for an hour: a withdrawn
 * publication's photograph stops being served within that hour.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!safeId(id)) return missing();
  const asked = new URL(request.url).searchParams.get("w");
  const width = asked === null ? null : Number(asked);
  if (width !== null && !widths.includes(width)) return missing();
  try {
    const rows = await publishedNews();
    if (!rows.some(row => row.snapshot.photos.some(photo => photo.src === `/api/news/media/${id}`))) return missing();
    const assets = await (await publicNewsRequest(`/rest/v1/medresa_admin_assets?id=eq.${encodeURIComponent(id)}&origin=eq.upload&select=bucket,object_path,mime&limit=1`)).json();
    const asset = Array.isArray(assets) && assets.length === 1 ? assets[0] : null;
    if (!asset || asset.bucket !== "medresa-news-preview" || asset.object_path !== `images/${id}.webp` || asset.mime !== "image/webp") return missing();
    const result = await publicNewsRequest(`/storage/v1/object/authenticated/medresa-news-preview/${asset.object_path}`);
    const bytes = await result.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 10*1024*1024) return missing();
    const headers = { "Content-Type": "image/webp", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" };
    if (width === null) return new Response(bytes, { headers: { ...headers, "Cache-Control": "no-store" } });
    const resized = await sharp(Buffer.from(bytes), { limitInputPixels: 40000000, animated: false })
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 80, effort: 4, smartSubsample: true })
      .toBuffer();
    return new Response(new Uint8Array(resized), {
      headers: { ...headers, "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=600" },
    });
  } catch { return missing(); }
}
