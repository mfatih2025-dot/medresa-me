/**
 * Responsive WebP variants of the site's own photographs, made at build time so that
 * no page asks Vercel's Image Optimization (/_next/image) to transform them.
 *
 * For every image under public/images and public/brand (but the alumni's "-full"
 * originals, which are shown as they are, for reading names) it writes
 *   public/images/_opt/<path without extension>-<width>.webp
 * at each width of WIDTHS below the image's own (capped) width, and at that width
 * itself. src/lib/images/loader.ts points next/image at these files.
 *
 * The widths each image has are kept in src/lib/images/manifest.json (committed, so
 * the loader knows them in the browser); `--check` only verifies it is current.
 * Encoded files are cached in .next/cache (kept by Vercel between builds), so a
 * build re-encodes only new or changed images.
 *
 *   node scripts/optimize-images.mjs           write variants and the manifest
 *   node scripts/optimize-images.mjs --check   fail if the manifest is out of date
 */
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import { mkdir, readdir, readFile, writeFile, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC = path.join(ROOT, "public");
const OUT = path.join(PUBLIC, "images", "_opt");
const CACHE = path.join(ROOT, ".next", "cache", "medresa-images");
const MANIFEST = path.join(ROOT, "src", "lib", "images", "manifest.json");

export const WIDTHS = [128, 384, 640, 1080, 1600, 2048];
const MAX = WIDTHS[WIDTHS.length - 1];
const QUALITY = 80;
const SOURCES = ["images", "brand"];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (p !== OUT) out.push(...(await walk(p)));
    } else if (/\.(jpe?g|png|webp)$/i.test(entry.name) && !/-full\.[a-z]+$/i.test(entry.name)) out.push(p);
  }
  return out;
}

/** The widths an image of this width is offered at: the listed ones below it, and its own. */
export function widthsFor(width) {
  const top = Math.min(width, MAX);
  return [...WIDTHS.filter((w) => w < top), top];
}

async function main() {
  const check = process.argv.includes("--check");
  const files = (await Promise.all(SOURCES.map((s) => walk(path.join(PUBLIC, s))))).flat().sort();
  const images = {};
  const jobs = [];
  for (const file of files) {
    const bytes = await readFile(file);
    const meta = await sharp(bytes).metadata();
    const width = meta.autoOrient?.width ?? meta.width;
    const src = "/" + path.relative(PUBLIC, file).split(path.sep).join("/");
    images[src] = width;
    if (!check) {
      const hash = createHash("sha1").update(bytes).digest("hex");
      for (const w of widthsFor(width)) jobs.push({ bytes, hash, src, w });
    }
  }
  const manifest = JSON.stringify({ widths: WIDTHS, images }, null, 2) + "\n";

  if (check) {
    const current = await readFile(MANIFEST, "utf8").catch(() => "");
    if (current !== manifest) {
      console.error("src/lib/images/manifest.json is out of date: run node scripts/optimize-images.mjs");
      process.exit(1);
    }
    console.log(`manifest current: ${files.length} images`);
    return;
  }

  await mkdir(CACHE, { recursive: true });
  await mkdir(path.dirname(MANIFEST), { recursive: true });
  let encoded = 0;
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: Math.max(2, cpus().length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const cached = path.join(CACHE, `${job.hash}-${job.w}-q${QUALITY}.webp`);
        const target = path.join(OUT, job.src.replace(/\.[^.]+$/, `-${job.w}.webp`));
        await mkdir(path.dirname(target), { recursive: true });
        if (!(await stat(cached).catch(() => null))) {
          await sharp(job.bytes)
            .rotate()
            .resize({ width: job.w, withoutEnlargement: true })
            .webp({ quality: QUALITY, alphaQuality: 100, effort: 4, smartSubsample: true })
            .toFile(cached);
          encoded++;
        }
        await copyFile(cached, target);
      }
    }),
  );
  await writeFile(MANIFEST, manifest);
  console.log(`images: ${files.length}, variants: ${jobs.length}, newly encoded: ${encoded}`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) await main();
