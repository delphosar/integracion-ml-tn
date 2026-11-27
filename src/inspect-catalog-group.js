/**
 * inspect-catalog-group.js
 *
 * Script de investigación one-off.
 * Propósito: confirmar el campo MLAU en la API de ML y verificar el endpoint
 * para buscar hermanos de un mismo grupo de colores.
 *
 * Correr con: node src/inspect-catalog-group.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const axios   = require('axios');
const { getDb }       = require('./db');
const { getItemDetail } = require('./ml-api');

const BASE_URL = 'https://api.mercadolibre.com';

// Los dos Portofino agrupados por color
const ITEMS = ['MLA4081308056', 'MLA4081250330'];

async function main() {
  await getDb();
  // Usamos el token del .env directamente para evitar refresh (que invalidaría el token del VPS)
  const token = process.env.ML_ACCESS_TOKEN;
  const userId = process.env.ML_USER_ID;

  const itemDetails = [];

  for (const itemId of ITEMS) {
    console.log(`\n${'='.repeat(80)}`);
    console.log(`ITEM: ${itemId}`);
    console.log('='.repeat(80));

    const item = await getItemDetail(itemId);
    itemDetails.push(item);

    // --- Claves top-level ---
    console.log('\n[Claves top-level]:');
    console.log(Object.keys(item).join(', '));

    // --- Campos de agrupación ---
    console.log('\n[Campos de agrupación]:');
    console.log('  catalog_product_id :', item.catalog_product_id  ?? '(no presente)');
    console.log('  user_product_id    :', item.user_product_id     ?? '(no presente)');
    console.log('  family_id          :', item.family_id           ?? '(no presente)');
    console.log('  item_relations     :', JSON.stringify(item.item_relations ?? [], null, 2));

    // --- Atributos relacionados con color ---
    const colorAttrs = (item.attributes ?? []).filter(a =>
      ['COLOR', 'MAIN_COLOR'].includes((a.id ?? '').toUpperCase()) ||
      (a.name ?? '').toLowerCase().includes('color')
    );
    console.log('\n[Atributos color]:');
    if (colorAttrs.length > 0) {
      for (const a of colorAttrs) {
        console.log(`  id="${a.id}"  name="${a.name}"  value_name="${a.value_name}"  value_id=${a.value_id}`);
      }
    } else {
      console.log('  (ningún atributo con id/name de color)');
      console.log('\n  [TODOS los atributos]:');
      for (const a of (item.attributes ?? [])) {
        console.log(`    id="${a.id}"  name="${a.name}"  value_name="${a.value_name}"`);
      }
    }

    // --- Variaciones ---
    console.log(`\n[Variaciones]: ${item.variations?.length ?? 0}`);
    if (item.variations?.length) {
      for (const v of item.variations.slice(0, 3)) {
        console.log(`  id=${v.id}  attr_comb:${JSON.stringify(v.attribute_combinations ?? [])}`);
      }
    }
  }

  // --- Testear endpoints de búsqueda de hermanos ---
  const item0 = itemDetails[0];
  const groupCandidates = {
    catalog_product_id: item0.catalog_product_id,
    user_product_id:    item0.user_product_id,
    family_id:          item0.family_id,
  };

  const hasAny = Object.values(groupCandidates).some(Boolean);
  if (!hasAny) {
    console.log('\n[!] Ningún campo de agrupación encontrado. Revisar item_relations manualmente.');
    console.log('    item_relations[0]:', JSON.stringify(itemDetails[0].item_relations ?? []));
    return;
  }

  for (const [param, value] of Object.entries(groupCandidates)) {
    if (!value) continue;

    console.log(`\n${'='.repeat(80)}`);
    console.log(`Buscando hermanos por ${param}="${value}" (users/${userId}/items/search)`);

    // Intento 1: ?{param}={value}
    try {
      const { data } = await axios.get(
        `${BASE_URL}/users/${userId}/items/search`,
        {
          headers: { Authorization: `Bearer ${token}` },
          params: { [param]: value },
        }
      );
      console.log(`  → results: ${JSON.stringify(data.results ?? [])}`);
      console.log(`  → paging : ${JSON.stringify(data.paging ?? {})}`);
    } catch (err) {
      console.log(`  → ERROR: HTTP ${err.response?.status} — ${err.response?.data?.message ?? err.message}`);
    }
  }

  // --- Verificar que ambos items comparten el mismo valor de agrupación ---
  console.log('\n[Comparación de campos entre los dos items]:');
  for (const f of ['catalog_product_id', 'user_product_id', 'family_id']) {
    const v0 = itemDetails[0]?.[f] ?? null;
    const v1 = itemDetails[1]?.[f] ?? null;
    const match = v0 !== null && v0 === v1 ? '✓ IGUAL' : (v0 === null && v1 === null ? '— ambos null' : '✗ DISTINTO');
    console.log(`  ${f}: "${v0}" | "${v1}" → ${match}`);
  }

  console.log('\n[Listo]');
}

main().catch(err => {
  console.error('[inspect-catalog-group] Error:', err.message);
  if (err.response?.data) console.error(JSON.stringify(err.response.data));
  process.exit(1);
});
