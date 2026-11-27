/**
 * diag-phase-b.js
 * Diagnóstico de Phase B: ¿por qué EcomExperts no encuentra TN:360459048?
 * Uso: node src/diag-phase-b.js [tnProductId] [mlItemId]
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

const TN_ID  = process.argv[2] ?? '360459048';
const ML_ID  = process.argv[3] ?? 'MLA3763262672';

async function main() {
  console.log(`\nDiagnóstico Phase B`);
  console.log(`  TN product:  ${TN_ID}`);
  console.log(`  ML item:     ${ML_ID}\n`);

  // ── Test 1: listings.readByChannel (la query actual) ────────────────────
  console.log('── Test 1: listings.readByChannel ──');
  try {
    const r1 = await graphql(`{
      listings {
        readByChannel(owner: tiendanube, productId: "${TN_ID}") {
          id
        }
      }
    }`);
    console.log('  Resultado RAW:', JSON.stringify(r1, null, 2));
    const arr = r1?.listings?.readByChannel;
    console.log(`  arr = ${JSON.stringify(arr)} → primer item = ${arr?.[0] ? JSON.stringify(arr[0]) : 'null (PROBLEMA)'}`);
  } catch (err) {
    console.error('  ERROR (silenciado normalmente):', err.message);
  }

  // ── Test 2: Misma query con productId como número ───────────────────────
  console.log('\n── Test 2: readByChannel con productId como entero ──');
  try {
    const r2 = await graphql(`{
      listings {
        readByChannel(owner: tiendanube, productId: ${TN_ID}) {
          id
        }
      }
    }`);
    console.log('  Resultado RAW:', JSON.stringify(r2, null, 2));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // ── Test 3: nubeListings — ¿EcomExperts tiene el producto TN? ───────────
  console.log('\n── Test 3: nubeListings (lista) ──');
  try {
    const r3 = await graphql(`{
      nubeListings {
        readList(filters: { productId: "${TN_ID}" }) {
          id
          productId
        }
      }
    }`);
    console.log('  Resultado RAW:', JSON.stringify(r3, null, 2));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // ── Test 4: mlListings para el item ML ──────────────────────────────────
  console.log('\n── Test 4: mlListings.read para el item ML ──');
  try {
    const r4 = await graphql(`{
      mlListings {
        read(id: "${ML_ID}") {
          id
          productListings {
            product { id sku }
            productVariantListings {
              ownerId
              variant { id sku }
            }
          }
        }
      }
    }`);
    console.log('  Resultado RAW:', JSON.stringify(r4, null, 2));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // ── Test 5: nubeMlListings para el item ML ──────────────────────────────
  console.log('\n── Test 5: nubeMlListings para el item ML ──');
  try {
    const r5 = await graphql(`{
      nubeMlListings {
        readList(filters: { externalId: "${ML_ID}" }) {
          id
          externalId
          linked
        }
      }
    }`);
    console.log('  Resultado RAW:', JSON.stringify(r5, null, 2));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // ── Test 6: listings más amplio sin filtro de productId ─────────────────
  console.log('\n── Test 6: listings.readByChannel sin productId (solo channel) ──');
  try {
    const r6 = await graphql(`{
      listings {
        readByChannel(owner: tiendanube) {
          id
          productId
        }
      }
    }`);
    const arr6 = r6?.listings?.readByChannel ?? [];
    console.log(`  Total listings TN: ${arr6.length}`);
    const found = arr6.find(l => String(l.productId) === String(TN_ID));
    console.log(`  ¿Encontrado TN:${TN_ID}? ${found ? JSON.stringify(found) : 'NO'}`);
    if (arr6.length > 0) console.log('  Primeros 5:', JSON.stringify(arr6.slice(0,5)));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }
}

main().catch(err => {
  console.error('Error fatal:', err.message);
  process.exit(1);
});
