require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

const ML_ID   = process.argv[2] ?? 'MLA3763262672';
const NUBE_ML_ID = process.argv[3] ?? '93370164';  // de mlListings.read
const TN_LISTING_ID = process.argv[4] ?? '93398226'; // de listings.readByChannel

async function introspect(typeName) {
  const r = await graphql(`{
    __type(name: "${typeName}") {
      name kind
      inputFields { name type { name kind ofType { name kind ofType { name kind } } } }
      fields      { name type { name kind ofType { name kind ofType { name kind } } } }
    }
  }`);
  return r?.__type;
}

async function main() {
  // ProductListingLinkInput — qué espera productListing
  console.log('── ProductListingLinkInput ──');
  console.log(JSON.stringify(await introspect('ProductListingLinkInput'), null, 2));

  // MtListingRule — qué campos tiene la regla
  console.log('\n── MtListingRule ──');
  console.log(JSON.stringify(await introspect('MtListingRule'), null, 2));

  // searchTerm en mtListings.find
  console.log(`\n── mtListings.find(searchTerm: "${ML_ID}") ──`);
  try {
    const r = await graphql(`{
      mtListings {
        find(searchTerm: { value: "${ML_ID}" }) {
          data { id owner ownerId linked syncStock mtListingRule { id } }
        }
      }
    }`);
    const data = r?.mtListings?.find?.data ?? [];
    console.log(`  Encontrados: ${data.length}`);
    console.log(JSON.stringify(data, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
