require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

async function main() {
  // Qué queries tiene MtListingsQuery
  console.log('── MtListingsQuery fields ──');
  try {
    const r = await graphql(`{
      __type(name: "MtListingsQuery") {
        fields {
          name
          args { name type { name kind ofType { name kind } } }
          type { name kind ofType { name kind } }
        }
      }
    }`);
    console.log(JSON.stringify(r?.__type?.fields, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }

  // Qué mutations tiene MtListingsMutation
  console.log('\n── MtListingsMutation fields ──');
  try {
    const r = await graphql(`{
      __type(name: "MtListingsMutation") {
        fields {
          name
          args { name type { name kind ofType { name kind } } }
        }
      }
    }`);
    console.log(JSON.stringify(r?.__type?.fields, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }

  // Qué tipo es MtListing (el objeto que devuelven las mutaciones)
  console.log('\n── MtListing type ──');
  try {
    const r = await graphql(`{
      __type(name: "MtListing") {
        fields {
          name
          type { name kind ofType { name kind } }
        }
      }
    }`);
    console.log(JSON.stringify(r?.__type?.fields, null, 2));
  } catch (err) { console.error('ERROR:', err.message); }
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
