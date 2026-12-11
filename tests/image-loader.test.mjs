import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { moduleLoader } from "../scripts/lib/load-typescript.mjs";

const manifest = JSON.parse(readFileSync("src/lib/images/manifest.json", "utf8"));
const load = moduleLoader({ "./manifest.json": manifest });
const { default: loader, pickWidth } = load("src/lib/images/loader");

test("image manifest matches the photographs in public/", () => {
  execFileSync(process.execPath, ["scripts/optimize-images.mjs", "--check"], { stdio: "pipe" });
});

test("own photographs never go to /_next/image: the smallest WebP variant that covers the width", () => {
  assert.equal(loader({ src: "/images/zivot/internat.jpg", width: 750, quality: 75 }), "/images/_opt/images/zivot/internat-1080.webp");
  assert.equal(loader({ src: "/images/zivot/internat.jpg", width: 640, quality: 75 }), "/images/_opt/images/zivot/internat-640.webp");
  // never wider than the photograph itself
  const own = manifest.images["/brand/medresa-logo.png"];
  assert.equal(loader({ src: "/brand/medresa-logo.png", width: 3840 }), `/images/_opt/brand/medresa-logo-${Math.min(own, 2048)}.webp`);
});

test("news uploads are resized by their own route; anything else is left as served", () => {
  assert.equal(loader({ src: "/api/news/media/4dfee33b-d295-46e4-9969-79b0940bfab8", width: 828 }), "/api/news/media/4dfee33b-d295-46e4-9969-79b0940bfab8?w=1080");
  const ig = "https://scontent.cdninstagram.com/v/x.jpg?a=1";
  assert.equal(loader({ src: ig, width: 640 }), ig);
  assert.equal(pickWidth(99999), manifest.widths.at(-1));
});

test("every width any photograph can ask for was generated (after a build)", { skip: !existsSync("public/images/_opt") }, () => {
  for (const src of Object.keys(manifest.images)) {
    for (const w of [16, 64, 256, 640, 750, 1080, 1920, 3840]) {
      const url = loader({ src, width: w });
      assert.ok(existsSync("public" + url), `${src} @${w} → ${url}`);
    }
  }
});

test("/api/news/media/<id>?w= resizes a published upload to that width; unknown widths and unpublished ids are 404", async () => {
  const sharp = (await import("sharp")).default;
  const id = "4dfee33b-d295-46e4-9969-79b0940bfab8";
  const original = await sharp({ create: { width: 1536, height: 2048, channels: 3, background: "#2a6" } }).webp({ lossless: true }).toBuffer();
  const route = moduleLoader({
    "./manifest.json": manifest,
    "@/lib/images/manifest.json": manifest,
    "@/server/public/news": {
      publishedNews: async () => [{ snapshot: { photos: [{ src: `/api/news/media/${id}` }] } }],
      publicNewsRequest: async (path) => path.startsWith("/rest/")
        ? new Response(JSON.stringify([{ bucket: "medresa-news-preview", object_path: `images/${id}.webp`, mime: "image/webp" }]))
        : new Response(original),
    },
  })("src/app/api/news/media/[id]/route");
  const get = (q, which = id) => route.GET(new Request(`http://x/api/news/media/${which}${q}`), { params: Promise.resolve({ id: which }) });

  const resized = await get("?w=640");
  assert.equal(resized.status, 200);
  assert.equal(resized.headers.get("content-type"), "image/webp");
  assert.match(resized.headers.get("cache-control"), /public.*s-maxage=3600/);
  const meta = await sharp(Buffer.from(await resized.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [640, 853]);

  const asIs = await get("");
  assert.equal(asIs.status, 200);
  assert.match(asIs.headers.get("cache-control"), /no-store/);
  assert.equal((await asIs.arrayBuffer()).byteLength, original.length);

  assert.equal((await get("?w=641")).status, 404);
  assert.equal((await get("?w=640", "b80440f4-690f-4688-b104-a2de34eb0524")).status, 404);
});
