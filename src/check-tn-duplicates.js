import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const db = new Database(join(__dirname, '../data/ml_products.db'));

// 1. TN IDs duplicados en la tabla tn_products
const dups = db.prepare(`
  SELECT tn_product_id, COUNT(*) as cnt, GROUP_CONCAT(ml_item_id) as mls
  FROM tn_products
  GROUP BY tn_product_id
  HAVING cnt > 1
`).all();

console.log('\n=== TN IDs duplicados en tn_products ===');
console.log('Total:', dups.length);
dups.forEach(d => console.log(`  TN:${d.tn_product_id} → ${d.cnt} veces | MLAs: ${d.mls}`));

// 2. ML IDs duplicados (mismo ML apuntando a dos TN distintos)
const mlDups = db.prepare(`
  SELECT ml_item_id, COUNT(*) as cnt, GROUP_CONCAT(tn_product_id) as tns
  FROM tn_products
  GROUP BY ml_item_id
  HAVING cnt > 1
`).all();

console.log('\n=== ML IDs duplicados en tn_products ===');
console.log('Total:', mlDups.length);
mlDups.forEach(d => console.log(`  ${d.ml_item_id} → ${d.cnt} veces | TNs: ${d.tns}`));

// 3. Resumen general
const total = db.prepare(`SELECT COUNT(*) as cnt FROM tn_products`).get();
const pending = db.prepare(`SELECT COUNT(*) as cnt FROM tn_products WHERE ecom_link_pending = 1`).get();
console.log('\n=== Resumen tn_products ===');
console.log(`  Total: ${total.cnt} | Pending: ${pending.cnt}`);
