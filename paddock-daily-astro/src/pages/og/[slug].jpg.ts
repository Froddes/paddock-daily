import { getArticles, getAssetUrl } from '../../lib/directus.js';

export async function getStaticPaths() {
  const articles = await getArticles({ limit: -1 });
  return articles
    .filter((a) => a.featured_image)
    .map((a) => ({ params: { slug: a.slug }, props: { fileId: a.featured_image } }));
}

async function download(url, intentos = 3) {
  let error;
  for (let i = 0; i < intentos; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      error = new Error(`${res.status} al descargar ${url}`);
    } catch (e) {
      error = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw error;
}

export async function GET({ props }) {
  const url = getAssetUrl(props.fileId, { width: 1200, height: 630, quality: 80 });
  const buffer = await download(url);
  return new Response(buffer, { headers: { 'Content-Type': 'image/jpeg' } });
}
