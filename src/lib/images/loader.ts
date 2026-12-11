/**
 * next/image loader: every image is resized without Vercel's Image Optimization
 * (/_next/image), which is metered.
 *
 * - The site's own photographs (public/images, public/brand) → the WebP variant made
 *   at build time by scripts/optimize-images.mjs: the smallest one at least as wide
 *   as asked, never wider than the photograph itself.
 * - News photographs uploaded in the administration (/api/news/media/<id>) → that
 *   route, resized there to the asked width (one of the same widths) and cached.
 * - Anything else (the Instagram/Facebook CDN, admin previews) → as it is served.
 */
import type { ImageLoaderProps } from "next/image";
import manifest from "./manifest.json";

const images: Record<string, number> = manifest.images;
const widths: readonly number[] = manifest.widths;

/** The smallest listed width that covers `asked`, or the largest when none does. */
export function pickWidth(asked: number, available: readonly number[] = widths): number {
  return available.find((w) => w >= asked) ?? available[available.length - 1];
}

export default function medresaImageLoader({ src, width }: ImageLoaderProps): string {
  const own = images[src];
  if (own) {
    const top = Math.min(own, widths[widths.length - 1]);
    const available = [...widths.filter((w) => w < top), top];
    return `/images/_opt${src.replace(/\.[^.]+$/, "")}-${pickWidth(width, available)}.webp`;
  }
  if (/^\/api\/news\/media\/[\w-]+$/.test(src)) return `${src}?w=${pickWidth(width)}`;
  return src;
}
