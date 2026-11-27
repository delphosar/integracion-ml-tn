require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { graphql } = require('./ecom-api');

graphql(`{
  listings {
    readByChannel(owner: tiendanube, productId: "360459048") {
      id
    }
  }
}`)
.then(r => console.log('OK:', JSON.stringify(r)))
.catch(err => console.error('ERROR:', err.message));
