/**
 * Cliente mínimo para la API REST de Directus. Todas las funciones se
 * llaman desde el frontmatter de páginas/componentes .astro, que se
 * ejecuta en build time (sitio estático) — no hay llamadas a Directus
 * desde el navegador del visitante.
 *
 * Construimos el filtro como objeto y lo mandamos con JSON.stringify en
 * el parámetro "filter" en vez de la notación de corchetes
 * (filter[category][slug][_eq]=f1) porque es más fiable y menos propensa
 * a errores de sintaxis silenciosos.
 */

const BASE_URL = (import.meta.env.PUBLIC_DIRECTUS_URL || 'http://localhost:8055').replace(/\/$/, '');

// Artículos por página en los listados de categoría. Vive aquí (en vez de
// como `const` suelta en cada .astro) porque `getStaticPaths()` se
// ejecuta en un scope aislado y solo puede ver imports, no variables
// declaradas en el frontmatter del propio archivo.
export const PER_PAGE = 13;

// Construye la URL pública del asset (imagen) servido por Directus a
// partir del UUID del archivo. Devuelve null si no hay imagen, para que
// los componentes puedan decidir fácilmente si mostrar la foto real o
// caer al placeholder generado.
export function getAssetUrl(fileId, { width, height, quality = 80, fit = 'cover' } = {}) {
  if (!fileId) return null;
  const qs = new URLSearchParams();
  if (width) qs.set('width', String(width));
  if (height) qs.set('height', String(height));
  if (quality) qs.set('quality', String(quality));
  if (fit) qs.set('fit', fit);
  const query = qs.toString();
  return `${BASE_URL}/assets/${fileId}${query ? `?${query}` : ''}`;
}

function buildQuery({ filter, fields, sort, limit, offset } = {}) {
  const qs = new URLSearchParams();
  if (filter) qs.set('filter', JSON.stringify(filter));
  if (fields) qs.set('fields', fields.join(','));
  if (sort) qs.set('sort', sort);
  if (limit) qs.set('limit', String(limit));
  if (offset) qs.set('offset', String(offset));
  return qs.toString();
}

async function directusFetch(collection, params) {
  const query = buildQuery(params);
  const url = `${BASE_URL}/items/${collection}${query ? `?${query}` : ''}`;
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Directus /items/${collection} -> ${res.status}: ${body}`);
  }
  const json = await res.json();
  return json.data;
}

const PUBLISHED = { status: { _eq: 'published' } };

// --- Categorías ---

// Campos de imagen editables desde Directus (colección categories):
//   logo          → logo para fondos oscuros (normalmente el blanco)
//   logo_onlight  → logo para fondos claros (opcional; si falta se usa `logo`)
//   banner        → foto de cabecera de la categoría y de la tarjeta de "Todo el paddock"
// Si un campo está vacío, la web cae a los archivos de public/ (como hasta ahora).
const CATEGORY_FIELDS = ['id', 'name', 'slug', 'description', 'logo', 'logo_onlight', 'banner'];

// Se pide una sola vez por build y se reutiliza (Header, Footer, logos...).
let categoriesPromise = null;
export function getCategories() {
  if (!categoriesPromise) {
    categoriesPromise = directusFetch('categories', { fields: CATEGORY_FIELDS, sort: 'name' });
  }
  return categoriesPromise;
}

const slugKey = (s = '') => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Busca una categoría por slug (tolerante a guiones/mayúsculas) en la lista cacheada.
export async function findCategory(slug) {
  if (!slug) return null;
  const all = await getCategories();
  return all.find((c) => c.slug === slug) || all.find((c) => slugKey(c.slug) === slugKey(slug)) || null;
}

// URL del archivo original, sin transformaciones (necesario para SVG).
export function getRawAssetUrl(fileId) {
  return fileId ? `${BASE_URL}/assets/${fileId}` : null;
}

// Logos de categoría: se descargan en build time y se publican como
// ficheros propios en /cat-logo/ (ver src/pages/cat-logo/[file].ts). Así no
// dependen de las cabeceras de Directus ni de que el visitante llegue a él.
// Si la descarga falla, cae a la URL normal del asset.
const logoFiles = new Map();

export function loadLogo(fileId) {
  if (!fileId) return Promise.resolve(null);
  if (!logoFiles.has(fileId)) {
    logoFiles.set(
      fileId,
      (async () => {
        try {
          const res = await fetch(getRawAssetUrl(fileId));
          if (!res.ok) return null;
          const buf = Buffer.from(await res.arrayBuffer());
          let type = (res.headers.get('content-type') || '').split(';')[0].trim();
          const head = buf.subarray(0, 300).toString('utf8').toLowerCase();
          if (head.includes('<svg') || head.includes('<?xml')) type = 'image/svg+xml';
          if (!type.startsWith('image/')) return null;
          const ext = type === 'image/svg+xml' ? 'svg' : type.split('/')[1].replace('jpeg', 'jpg');
          return { buf, type, ext };
        } catch {
          return null;
        }
      })(),
    );
  }
  return logoFiles.get(fileId);
}

export async function getInlineAssetUrl(fileId) {
  if (!fileId) return null;
  const logo = await loadLogo(fileId);
  return logo ? `/cat-logo/${fileId}.${logo.ext}` : getRawAssetUrl(fileId);
}

export async function getCategoryBySlug(slug) {
  const items = await directusFetch('categories', {
    filter: { slug: { _eq: slug } },
    fields: CATEGORY_FIELDS,
    limit: 1,
  });
  return items[0] || null;
}

// Devuelve un mapa { [category_id]: count } de artículos publicados por
// categoría, vía el endpoint de agregación de Directus.
export async function getArticleCountsByCategory() {
  const qs = new URLSearchParams();
  qs.set('aggregate[count]', 'id');
  qs.set('groupBy[]', 'category');
  qs.set('filter', JSON.stringify(PUBLISHED));
  const res = await fetch(`${BASE_URL}/items/articles?${qs.toString()}`);
  if (!res.ok) return {};
  const json = await res.json();
  const map = {};
  for (const row of json.data || []) {
    if (row.category != null) map[row.category] = Number(row.count?.id ?? 0);
  }
  return map;
}

// --- Autores ---

export function getAuthors() {
  return directusFetch('authors', {
    fields: ['id', 'name', 'bio', 'role', 'avatar'],
    sort: 'name',
  });
}

// --- Artículos ---

const ARTICLE_FIELDS = [
  'id', 'title', 'slug', 'dek', 'body', 'reading_time', 'featured',
  'published_date', 'status', 'featured_image',
  'category.id', 'category.name', 'category.slug',
  'author.id', 'author.name', 'author.role', 'author.avatar',
];

export function getArticles({ categorySlug, limit, offset, featured, excludeSlug } = {}) {
  const filter = { ...PUBLISHED };
  if (categorySlug) filter.category = { slug: { _eq: categorySlug } };
  if (featured !== undefined) filter.featured = { _eq: featured };
  if (excludeSlug) filter.slug = { _neq: excludeSlug };
  return directusFetch('articles', {
    filter,
    fields: ARTICLE_FIELDS,
    sort: '-published_date',
    limit,
    offset,
  });
}

// Nº total de artículos publicados que cumplen el filtro — para calcular
// cuántas páginas hacen falta en la paginación de categoría. Vía el
// endpoint de agregación de Directus (no trae los artículos, solo cuenta).
export async function getArticleCount({ categorySlug } = {}) {
  const filter = { ...PUBLISHED };
  if (categorySlug) filter.category = { slug: { _eq: categorySlug } };
  const qs = new URLSearchParams();
  qs.set('aggregate[count]', 'id');
  qs.set('filter', JSON.stringify(filter));
  const res = await fetch(`${BASE_URL}/items/articles?${qs.toString()}`);
  if (!res.ok) return 0;
  const json = await res.json();
  return Number(json.data?.[0]?.count?.id ?? 0);
}

export async function getArticleBySlug(slug) {
  const items = await directusFetch('articles', {
    filter: { ...PUBLISHED, slug: { _eq: slug } },
    fields: ARTICLE_FIELDS,
    limit: 1,
  });
  return items[0] || null;
}

// --- Columnas de opinión ---

const OPINION_FIELDS = [
  'id', 'title', 'slug', 'dek', 'body', 'published_date', 'status',
  'category.id', 'category.name', 'category.slug',
  'author.id', 'author.name', 'author.role', 'author.bio', 'author.avatar',
];

export function getOpinionColumns({ limit, categorySlug, excludeSlug } = {}) {
  const filter = { ...PUBLISHED };
  if (categorySlug) filter.category = { slug: { _eq: categorySlug } };
  if (excludeSlug) filter.slug = { _neq: excludeSlug };
  return directusFetch('opinion_columns', {
    filter,
    fields: OPINION_FIELDS,
    sort: '-published_date',
    limit,
  });
}

export async function getOpinionColumnBySlug(slug) {
  const items = await directusFetch('opinion_columns', {
    filter: { ...PUBLISHED, slug: { _eq: slug } },
    fields: OPINION_FIELDS,
    limit: 1,
  });
  return items[0] || null;
}

// --- Formato de fechas ---

const DATE_FORMATTER = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function formatDate(isoString) {
  if (!isoString) return '';
  return DATE_FORMATTER.format(new Date(isoString));
}

// Aproximación "hace X" calculada contra el momento del build (para un
// sitio estático no hay forma de que sea exacta en todo momento; se
// recalcula en cada rebuild, que es cuando de verdad importa que sea
// fresca — justo después de publicar algo nuevo).
export function timeAgo(isoString) {
  if (!isoString) return '';
  const diffMs = Date.now() - new Date(isoString).getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return 'justo ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `hace ${days} día${days === 1 ? '' : 's'}`;
  return formatDate(isoString);
}
