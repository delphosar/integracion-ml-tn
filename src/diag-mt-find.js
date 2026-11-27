require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

const ML_ID = process.argv[2] ?? 'MLA3763262672';

async function main() {
  // Buscar MtListing por ML item ID (ownerId = "MLA...")
  console.log(`── mtListings.find para ML:${ML_ID} ──`);
  try {
    const r = await graphql(`{
      mtListings {
        find(filters: [{ filter: "ownerId", values: ["${ML_ID}"] }]) {
          data {
            id
            owner
            ownerId
            linked
            syncStock
            syncPrice
            mtListingRule { id }
          }
        }
      }
    }`);
    const data = r?.mtListings?.find?.data ?? [];
    console.log(`  Encontrados: ${data.length}`);
    console.log(JSON.stringify(data, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }

  // Introspect MtListingLinkInput
  console.log('\n── MtListingLinkInput fields ──');
  try {
    const r = await graphql(`{
      __type(name: "MtListingLinkInput") {
        inputFields { name type { name kind ofType { name kind } } }
      }
    }`);
    console.log(JSON.stringify(r?.__type?.inputFields, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }

  // MtListingFindResult para ver qué devuelve find
  console.log('\n── MtListingFindResult fields ──');
  try {
    const r = await graphql(`{
      __type(name: "MtListingFindResult") {
        fields { name type { name kind ofType { name } } }
      }
    }`);
    console.log(JSON.stringify(r?.__type?.fields, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
