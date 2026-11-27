require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

const NUBE_ML_ID = process.argv[2] ?? '93370164'; // mlListings.read id
const TN_LISTING_ID = process.argv[3] ?? '93398226'; // listings.readByChannel id
const ML_ITEM_ID = process.argv[4] ?? 'MLA3763262672';

async function main() {
  console.log(`\nnubeMlId=${NUBE_ML_ID} | tnListingId=${TN_LISTING_ID} | mlItemId=${ML_ITEM_ID}\n`);

  // Test 1: ¿mtListings conoce el nubeMlId?
  console.log('── Test 1: mtListings.read(nubeMlId) ──');
  try {
    const r = await graphql(`{
      mtListings {
        read(id: "${NUBE_ML_ID}") {
          id
        }
      }
    }`);
    console.log('  RAW:', JSON.stringify(r));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // Test 2: ¿mtListings conoce el TN listing id?
  console.log('\n── Test 2: mtListings.read(tnListingId) ──');
  try {
    const r = await graphql(`{
      mtListings {
        read(id: "${TN_LISTING_ID}") {
          id
        }
      }
    }`);
    console.log('  RAW:', JSON.stringify(r));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // Test 3: nubeMlListings — buscar por externalId (= ML item id)
  console.log('\n── Test 3: nubeMlListings.read(mlItemId) ──');
  try {
    const r = await graphql(`{
      nubeMlListings {
        read(id: "${ML_ITEM_ID}") {
          id
          linked
        }
      }
    }`);
    console.log('  RAW:', JSON.stringify(r));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // Test 4: nubeMlListings.read(nubeMlId) — por el id numérico
  console.log('\n── Test 4: nubeMlListings.read(nubeMlId) ──');
  try {
    const r = await graphql(`{
      nubeMlListings {
        read(id: "${NUBE_ML_ID}") {
          id
          linked
        }
      }
    }`);
    console.log('  RAW:', JSON.stringify(r));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }

  // Test 5: Estado actual del listing TN en EcomExperts (listings.read)
  console.log('\n── Test 5: listings.read(tnListingId) ──');
  try {
    const r = await graphql(`{
      listings {
        read(id: ${TN_LISTING_ID}) {
          id
          productId
        }
      }
    }`);
    console.log('  RAW:', JSON.stringify(r));
  } catch (err) {
    console.error('  ERROR:', err.message);
  }
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
