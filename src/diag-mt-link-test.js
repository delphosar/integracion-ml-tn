/**
 * Prueba mtListings.link para crear el MtListing de un item ML
 * y luego asigna la regla de stock con el ID correcto.
 *
 * Uso: node src/diag-mt-link-test.js [nubeMlId] [erpProductId1] [erpProductId2]
 * Ejemplo: node src/diag-mt-link-test.js 93370164 12300937 12351161
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

const NUBE_ML_ID  = process.argv[2] ?? '93370164';
const ERP_IDS     = process.argv.slice(3).filter(Boolean); // ej: ["12300937","12351161"]
const RULE_ID     = '4129';

async function main() {
  if (ERP_IDS.length === 0) {
    console.error('Faltan ERP product IDs. Uso: node diag-mt-link-test.js <nubeMlId> <erpId1> [erpId2]');
    process.exit(1);
  }

  const productListingItems = ERP_IDS
    .map(id => `{ productId: ${id}, qty: 1 }`)
    .join(', ');

  console.log(`nubeMlId: ${NUBE_ML_ID} | erpIds: ${ERP_IDS.join(', ')}\n`);

  // Test 1: mtListings.link — crear/obtener el MtListing
  console.log('── mtListings.link ──');
  let mtListingId = null;
  try {
    const r = await graphql(`
      mutation {
        mtListings {
          link(input: [{
            listingId: "${NUBE_ML_ID}",
            productListing: [${productListingItems}]
          }]) {
            id
            ownerId
            linked
            syncStock
            mtListingRule { id title stockRule }
          }
        }
      }
    `);
    const result = r?.mtListings?.link;
    console.log('  Resultado:', JSON.stringify(result, null, 2));
    // Puede ser array o un solo objeto
    const first = Array.isArray(result) ? result[0] : result;
    mtListingId = first?.id ?? null;
    console.log(`  → MtListing.id = ${mtListingId}`);
  } catch (err) { console.error('  ERROR:', err.message); return; }

  if (!mtListingId) {
    console.log('  No se obtuvo MtListing.id — no se puede continuar.');
    return;
  }

  // Test 2: asignateListingRule con el ID correcto
  console.log(`\n── asignateListingRule(mtListingId=${mtListingId}, ruleId=${RULE_ID}) ──`);
  try {
    const r = await graphql(`
      mutation {
        mtListings {
          asignateListingRule(input: {
            mtListingId: "${mtListingId}",
            mtListingRuleId: "${RULE_ID}"
          }) { id mtListingRule { id title stockRule } }
        }
      }
    `);
    console.log('  Resultado:', JSON.stringify(r?.mtListings?.asignateListingRule, null, 2));
  } catch (err) { console.error('  ERROR:', err.message); return; }

  // Test 3: applyStockRuleToListing con el ID correcto
  console.log(`\n── applyStockRuleToListing(id=${mtListingId}) ──`);
  try {
    const r = await graphql(`
      mutation {
        mtListings {
          applyStockRuleToListing(id: "${mtListingId}") {
            id syncStock syncStockDate mtListingRule { id title stockRule }
          }
        }
      }
    `);
    console.log('  Resultado:', JSON.stringify(r?.mtListings?.applyStockRuleToListing, null, 2));
  } catch (err) { console.error('  ERROR:', err.message); }
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
