import { createRequire } from 'module';
const require = createRequire(import.meta.url);
require('dotenv').config({ path: require('path').join(process.cwd(), '.env') });
const { getDb, getTokens } = require('./db');
await getDb();
const t = getTokens();
console.log('ACCESS_TOKEN:', t?.access_token ?? process.env.ML_ACCESS_TOKEN);
console.log('REFRESH_TOKEN:', t?.refresh_token ?? process.env.ML_REFRESH_TOKEN);
