require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { getDb, rawQuery } = require('./db');

async function main() {
  await getDb();

  // Últimos 20 productos TN linkeados (ecom_link_pending=0)
  const linked = rawQuery(`
    SELECT t.ml_item_id, t.tn_product_id, i.title, i.status,
           (SELECT COUNT(*) FROM ml_variations v WHERE v.item_id = t.ml_item_id) as var_count
    FROM   tn_products t
    JOIN   ml_items i ON i.id = t.ml_item_id
    WHERE  t.ecom_link_pending = 0
    ORDER  BY CAST(t.tn_product_id AS INTEGER) DESC
    LIMIT  20
  `);

  console.log('\n=== Últimos 20 productos TN linkeados (ecom_link_pending=0) ===');
  linked.forEach(r => {
    const type = r.var_count > 0 ? `${r.var_count} vars` : 'simple';
    console.log(`  ML:${r.ml_item_id} → TN:${r.tn_product_id} [${type}] "${r.title.slice(0, 60)}" (${r.status})`);
  });

  // Estado general
  const stats = rawQuery(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN ecom_link_pending=0 THEN 1 ELSE 0 END) as linked,
      SUM(CASE WHEN ecom_link_pending=1 THEN 1 ELSE 0 END) as pending
    FROM tn_products
  `)[0];

  console.log(`\n=== Estado tn_products ===`);
  console.log(`  Total: ${stats.total} | Linkeados: ${stats.linked} | Pendientes: ${stats.pending}`);

  // Verificar caso Portofino específicamente
  const portofino = rawQuery(`
    SELECT t.ml_item_id, t.tn_product_id, t.ecom_link_pending, i.title
    FROM   tn_products t
    JOIN   ml_items i ON i.id = t.ml_item_id
    WHERE  t.ml_item_id IN ('MLA4081308056', 'MLA4081250330')
  `);
  console.log(`\n=== Portofino en DB ===`);
  if (portofino.length === 0) console.log('  No están en tn_products');
  portofino.forEach(r => console.log(`  ML:${r.ml_item_id} → TN:${r.tn_product_id} pending=${r.ecom_link_pending} "${r.title.slice(0,50)}"`));
}

main().catch(err => { console.error(err.message); process.exit(1); });
