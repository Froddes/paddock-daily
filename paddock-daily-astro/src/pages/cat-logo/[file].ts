import { getCategories, loadLogo } from '../../lib/directus.js';

export async function getStaticPaths() {
  const cats = await getCategories();
  const ids = [...new Set(cats.flatMap((c) => [c.logo, c.logo_onlight]).filter(Boolean))];
  const paths = [];
  for (const id of ids) {
    const logo = await loadLogo(id);
    if (logo) paths.push({ params: { file: `${id}.${logo.ext}` }, props: { logo } });
  }
  return paths;
}

export function GET({ props }) {
  return new Response(props.logo.buf, { headers: { 'Content-Type': props.logo.type } });
}