/**
 * sync-new-flow.js
 *
 * Flujo semi-automático: detecta publis nuevas en ML y las replica en TN,
 * luego completa el vínculo con EcomExperts cuando este las descubre.
 *
 * Phase A — Detectar y crear en TN:
 *   1. Obtiene todos los IDs actuales de ML (scroll)
 *   2. Compara contra ml_items en DB → encuentra nuevos
 *   3. Para cada nuevo activo: crea en TN, guarda en tn_products con ecom_link_pending=1
 *
 * Phase B — Completar link EcomExperts:
 *   1. Busca items con ecom_link_pending=1
 *   2. Para cada uno: consulta si EcomExperts ya descubrió el producto TN
 *   3. Si sí: obtiene ERP IDs vía mlListings.read y ejecuta listings.link()
 *   4. Marca ecom_link_pending=0 al completar
 *
 * Flags:
 *   --dry-run      No crea nada en TN ni linkea en EcomExperts
 *   --skip-create  Salta Phase A (solo corre Phase B)
 *   --skip-link    Salta Phase B (solo corre Phase A)
 *   --limit=N      Máximo N items a crear en Phase A (default: 20)
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const {
  getDb, upsertItem, saveToFile, rawQuery,
  saveTnProductPending, getPendingEcomLinks, markEcomLinked,
  saveCatalogGroupMember, getTnProductByCatalogGroup, getTnProduct,
} = require('./db');
const { getValidToken }        = require('./ml-auth');
const { getAllItemIds, getItemDetail, getItemDescription, getItemPromotions, getCatalogGroupSiblings } = require('./ml-api');
const { mapMlItemToTn, mapMlGroupToTn, extractColorLabel } = require('./ml-to-tn-mapper');
const tnApi                    = require('./tn-api');
const { getListingByTnProduct, getMlListingProducts, linkListingToErp, assignAndApplyStockRule } = require('./ecom-api');

const DRY_RUN     = process.argv.includes('--dry-run');
const SKIP_CREATE = process.argv.includes('--skip-create');
const SKIP_LINK   = process.argv.includes('--skip-link');
const LIMIT_ARG   = (process.argv.find(a => a.startsWith('--limit=')) ?? '').replace('--limit=', '');
const LIMIT       = LIMIT_ARG ? parseInt(LIMIT_ARG, 10) : 20;
const DELAY_MS    = parseInt(process.env.ML_REQUEST_DELAY_MS ?? '300', 10);
const TN_DELAY_MS = parseInt(process.env.TN_DELAY_MS ?? '1600', 10);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Sobreescribe price/original_price del item si hay una promo activa en ML
// (misma lógica que sync-delta — necesario para SMART/DEAL que no tocan el item directamente)
async function applyActivePromo(item) {
  const promos = await getItemPromotions(item.id, process.env.ML_ACCESS_TOKEN);
  await sleep(DELAY_MS);
  const activePromo = promos.find(p => p.status === 'started' && p.price > 0) ?? null;
  if (activePromo) {
    item.original_price = activePromo.original_price ?? item.price;
    item.price = activePromo.price;
    console.log(`    [PROMO:${activePromo.type}] price=${item.price} original=${item.original_price}`);
  }
}

// Helper de precios para variante individual (mismo mapeo que ml-to-tn-mapper)
function buildPricesHelper(sellingPrice, originalPrice) {
  if (originalPrice && originalPrice > sellingPrice) {
    return {
      price:             String(originalPrice),
      promotional_price: String(sellingPrice),
    };
  }
  return { price: String(sellingPrice ?? 0) };
}

// Resuelve si un item pertenece a un grupo MLAU y si el TN product ya existe
// Retorna { isGrouped, catalogProductId, existingTnId }
function resolveGrouping(item) {
  const catalogProductId = item.catalog_product_id ?? null;
  if (!catalogProductId) return { isGrouped: false, catalogProductId: null, existingTnId: null };
  const existingTnId = getTnProductByCatalogGroup(catalogProductId);
  return { isGrouped: true, catalogProductId, existingTnId };
}

// ---------------------------------------------------------------------------

async function main() {
  console.log(
    `[sync-new-flow] Iniciando` +
    `${DRY_RUN ? ' (DRY RUN)' : ''}` +
    `${SKIP_CREATE ? ' [--skip-create]' : ''}` +
    `${SKIP_LINK ? ' [--skip-link]' : ''}` +
    `...`
  );
  const started = Date.now();

  await getDb();

  // Obtener token fresco y asignarlo a process.env para que ml-api lo use
  const token = await getValidToken();
  process.env.ML_ACCESS_TOKEN = token;

  // ── Phase A ─────────────────────────────────────────────────────────────
  if (!SKIP_CREATE) {
    console.log('\n── Phase A: Detectar nuevos items ML y crear en TN ──');
    const statsA = await phaseA_DetectAndCreate();
    console.log(
      `   Resultado: ${statsA.created} creados | ${statsA.skipped} saltados | ${statsA.errors} errores`
    );

    console.log('\n── Phase A2: Re-chequear items conocidos sin TN (ahora con ref:sync) ──');
    const statsA2 = await phaseA2_RecheckExisting();
    console.log(
      `   Resultado: ${statsA2.created} creados | ${statsA2.skipped} sin ref:sync | ${statsA2.fetched} fetcheados desde ML | ${statsA2.errors} errores`
    );
  }

  // ── Phase B ─────────────────────────────────────────────────────────────
  if (!SKIP_LINK) {
    console.log('\n── Phase B: Completar links pendientes en EcomExperts ──');
    const statsB = await phaseB_LinkPendingEcom();
    console.log(
      `   Resultado: ${statsB.linked} linkeados | ${statsB.waiting} esperando EcomExperts | ${statsB.errors} errores`
    );
  }

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n[sync-new-flow] Listo en ${elapsed}s`);
}

// ---------------------------------------------------------------------------
// Phase A
// ---------------------------------------------------------------------------

async function phaseA_DetectAndCreate() {
  const stats = { created: 0, skipped: 0, errors: 0 };

  // 1. IDs actuales en ML (scroll completo)
  console.log('  Obteniendo IDs desde ML API...');
  const allMlIds = await getAllItemIds(process.env.ML_USER_ID);

  // 2. IDs ya guardados en DB
  const dbRows = rawQuery(`SELECT id FROM ml_items`);
  const dbIds  = new Set(dbRows.map(r => r.id));

  const newIds = allMlIds.filter(id => !dbIds.has(id));
  console.log(
    `  ${allMlIds.length} en ML | ${dbIds.size} en DB | ${newIds.length} nuevos` +
    (newIds.length > LIMIT ? ` (procesando primeros ${LIMIT})` : '')
  );

  if (newIds.length === 0) return stats;

  const toProcess = newIds.slice(0, LIMIT);

  for (const mlId of toProcess) {
    try {
      // Skip si ya está en tn_products (ej: procesado como hermano de grupo en esta misma corrida)
      if (getTnProduct(mlId)) {
        console.log(`  [SKIP] ${mlId} ya en tn_products (hermano de grupo)`);
        stats.skipped++;
        continue;
      }

      // Fetch completo del item
      const item = await getItemDetail(mlId);
      await sleep(DELAY_MS);
      item._description = await getItemDescription(mlId);
      item.description  = item._description ?? '';
      await sleep(DELAY_MS);

      // Siempre guardar en ml_items (para no volver a detectarlo como nuevo)
      upsertItem(item);

      if (item.status !== 'active') {
        console.log(`  [SKIP] ${mlId} status=${item.status} — guardado en DB, no se crea en TN`);
        stats.skipped++;
        continue;
      }

      if (!item.description?.includes('ref:sync')) {
        console.log(`  [SKIP] ${mlId} sin marker "ref:sync" — no se crea en TN`);
        stats.skipped++;
        continue;
      }

      const varCount = item.variations?.length ?? 0;
      const grouping  = resolveGrouping(item);
      console.log(`  [NUEVO] ${mlId} "${item.title.slice(0, 60)}" (${varCount} var${grouping.isGrouped ? ` | grupo:${grouping.catalogProductId}` : ''})`);

      if (!grouping.isGrouped) {
        // ── Flujo simple: 1 MLA → 1 TN product ──────────────────────────────
        await applyActivePromo(item);
        const tnPayload = mapMlItemToTn(item);
        if (!DRY_RUN) {
          const tnProduct = await tnApi.createProduct(tnPayload);
          await sleep(TN_DELAY_MS);
          saveTnProductPending(mlId, String(tnProduct.id));
          console.log(`    → TN:${tnProduct.id} creado (ecom_link_pending=1)`);
        } else {
          console.log(`    → [DRY-RUN] crearía en TN`);
        }
        stats.created++;

      } else if (grouping.existingTnId) {
        // ── Hermano tardío: nuevo color → agregar variante al TN existente ──
        console.log(`  [GROUPED-LATE] ${mlId} → hermano tardío del grupo TN:${grouping.existingTnId}`);
        await applyActivePromo(item);
        const colorLabel = extractColorLabel(item);
        const variantPayload = {
          ...buildPricesHelper(item.price, item.original_price),
          stock:                item.available_quantity ?? 0,
          sku:                  item.id,
          values:               [{ es: colorLabel }],
          inventory_management: 'default',
        };
        if (!DRY_RUN) {
          await tnApi.addVariant(grouping.existingTnId, variantPayload);
          await sleep(TN_DELAY_MS);
          saveTnProductPending(mlId, grouping.existingTnId, grouping.catalogProductId);
          saveCatalogGroupMember(grouping.catalogProductId, mlId, colorLabel);
          saveToFile();
          console.log(`    → Variante "${colorLabel}" agregada a TN:${grouping.existingTnId}`);
        } else {
          console.log(`    → [DRY-RUN] agregaría variante "${colorLabel}" a TN:${grouping.existingTnId}`);
        }
        stats.created++;

      } else {
        // ── Primer hermano del grupo: crear TN product con todos los colores ─
        await processGroupedItem(mlId, item, grouping.catalogProductId, stats);
      }

    } catch (err) {
      const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
      console.error(`  [ERROR] ${mlId}: ${detail.slice(0, 250)}`);
      stats.errors++;
    }

    await sleep(DELAY_MS);
  }

  if (!DRY_RUN && stats.created > 0) saveToFile();
  return stats;
}

// ---------------------------------------------------------------------------
// Phase A2
// ---------------------------------------------------------------------------

async function phaseA2_RecheckExisting() {
  const stats = { created: 0, skipped: 0, fetched: 0, errors: 0 };

  // Items activos que ya están en ml_items pero NO en tn_products
  const candidates = rawQuery(`
    SELECT i.id, i.title
    FROM   ml_items i
    WHERE  i.status = 'active'
      AND  i.id NOT IN (SELECT ml_item_id FROM tn_products)
  `);

  console.log(`  ${candidates.length} items activos en DB sin TN product`);
  if (candidates.length === 0) return stats;

  // Siempre fetchear descripción desde ML API (nunca usar cache) para detectar
  // cuando el cliente agrega "ref:sync" a una publi existente.
  // Se revisan TODOS los candidatos (sin LIMIT) porque el propósito es detectar
  // cambios en descripción — con LIMIT siempre revisaría los mismos N primeros.
  for (const row of candidates) {
    try {
      const desc = await getItemDescription(row.id);
      await sleep(DELAY_MS);
      stats.fetched++;

      // Actualizar cache en DB con el valor fresco
      rawQuery(
        `UPDATE ml_items SET description = ? WHERE id = ?`,
        [desc ?? '', row.id]
      );

      if (!desc?.includes('ref:sync')) {
        stats.skipped++;
        continue;
      }
      await createInTn(row.id, stats, desc);
      await sleep(TN_DELAY_MS);
    } catch (err) {
      const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
      console.error(`  [ERROR A2] ${row.id}: ${detail.slice(0, 250)}`);
      stats.errors++;
    }
  }

  if (!DRY_RUN && stats.created > 0) saveToFile();
  return stats;
}

// knownDesc: descripción ya confirmada (con ref:sync) desde Phase A2 — evita re-fetch
async function createInTn(mlId, stats, knownDesc = null) {
  try {
    // Skip si ya está en tn_products (procesado como hermano de grupo)
    if (getTnProduct(mlId)) {
      console.log(`  [SKIP A2] ${mlId} ya en tn_products`);
      stats.skipped++;
      return;
    }

    const item = await getItemDetail(mlId);
    await sleep(DELAY_MS);
    // Usar descripción conocida si está disponible, sino la del item
    item.description = knownDesc ?? item.description ?? '';
    item._description = item.description;

    const varCount = item.variations?.length ?? 0;
    const grouping  = resolveGrouping(item);
    console.log(`  [A2-NUEVO] ${mlId} "${item.title.slice(0, 60)}" (${varCount} var${grouping.isGrouped ? ` | grupo:${grouping.catalogProductId}` : ''})`);

    if (!grouping.isGrouped) {
      // Flujo simple
      await applyActivePromo(item);
      const tnPayload = mapMlItemToTn(item);
      if (!DRY_RUN) {
        const tnProduct = await tnApi.createProduct(tnPayload);
        saveTnProductPending(mlId, String(tnProduct.id));
        console.log(`    → TN:${tnProduct.id} creado (ecom_link_pending=1)`);
      } else {
        console.log(`    → [DRY-RUN] crearía en TN`);
      }
      stats.created++;

    } else if (grouping.existingTnId) {
      // Hermano tardío
      console.log(`  [GROUPED-LATE] ${mlId} → hermano tardío del grupo TN:${grouping.existingTnId}`);
      await applyActivePromo(item);
      const colorLabel = extractColorLabel(item);
      const variantPayload = {
        ...buildPricesHelper(item.price, item.original_price),
        stock:                item.available_quantity ?? 0,
        sku:                  item.id,
        values:               [{ es: colorLabel }],
        inventory_management: 'default',
      };
      if (!DRY_RUN) {
        await tnApi.addVariant(grouping.existingTnId, variantPayload);
        saveTnProductPending(mlId, grouping.existingTnId, grouping.catalogProductId);
        saveCatalogGroupMember(grouping.catalogProductId, mlId, colorLabel);
        saveToFile();
        console.log(`    → Variante "${colorLabel}" agregada a TN:${grouping.existingTnId}`);
      } else {
        console.log(`    → [DRY-RUN] agregaría variante "${colorLabel}" a TN:${grouping.existingTnId}`);
      }
      stats.created++;

    } else {
      // Primer hermano del grupo
      await processGroupedItem(mlId, item, grouping.catalogProductId, stats);
    }
  } catch (err) {
    const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    console.error(`  [ERROR A2] ${mlId}: ${detail.slice(0, 250)}`);
    stats.errors++;
  }
}

// ---------------------------------------------------------------------------
// Helpers de agrupación MLAU
// ---------------------------------------------------------------------------

/**
 * Procesa el primer hermano de un grupo MLAU: busca todos los hermanos activos
 * con ref:sync, construye un TN product con múltiples variantes de color y los
 * guarda todos apuntando al mismo tn_product_id.
 */
async function processGroupedItem(mlId, currentItem, catalogProductId, stats) {
  try {
    console.log(`  [GROUPED-NEW] ${mlId} — buscando hermanos del grupo ${catalogProductId}...`);

    // 1. Obtener todos los IDs del grupo
    let siblingIds = await getCatalogGroupSiblings(catalogProductId, process.env.ML_USER_ID);
    await sleep(DELAY_MS);

    // Garantizar que el item actual esté en la lista
    if (!siblingIds.includes(mlId)) siblingIds.push(mlId);
    console.log(`    Hermanos encontrados: [${siblingIds.join(', ')}]`);

    // 2. Fetch completo de cada hermano, filtrar activos + ref:sync
    const siblingItems = [];
    const colorLabels  = new Map();

    for (const sibId of siblingIds) {
      try {
        const isCurrent = sibId === mlId;
        const sibItem   = isCurrent ? currentItem : await getItemDetail(sibId);
        if (!isCurrent) await sleep(DELAY_MS);

        // Descripción: solo fetchear para los hermanos (el currentItem ya la tiene)
        if (!isCurrent) {
          sibItem._description = await getItemDescription(sibId);
          sibItem.description  = sibItem._description ?? '';
          await sleep(DELAY_MS);
        }

        // Siempre guardar en DB aunque no pase los filtros
        upsertItem(sibItem);

        if (sibItem.status !== 'active') {
          console.log(`    [SKIP-SIB] ${sibId} status=${sibItem.status}`);
          continue;
        }

        // El item actual ya confirmó ref:sync antes de llegar aquí
        if (!isCurrent && !sibItem.description?.includes('ref:sync')) {
          console.log(`    [SKIP-SIB] ${sibId} sin ref:sync`);
          continue;
        }

        await applyActivePromo(sibItem);
        const colorLabel = extractColorLabel(sibItem);
        colorLabels.set(sibId, colorLabel);
        siblingItems.push(sibItem);
        console.log(`    [SIB-OK] ${sibId} "${sibItem.title.slice(0, 50)}" → color="${colorLabel}"`);
      } catch (err) {
        console.warn(`    [WARN-SIB] Error fetcheando ${sibId}: ${err.message}`);
      }
    }

    if (siblingItems.length === 0) {
      console.warn(`    [WARN] Ningún hermano activo con ref:sync encontrado`);
      stats.skipped++;
      return;
    }

    // 3. Intentar mapear como grupo
    const tnPayload = mapMlGroupToTn(siblingItems, colorLabels);

    if (!tnPayload) {
      // Algún hermano tiene variations → caer al flujo simple solo para el item actual
      console.log(`    Fallback simple: creando ${mlId} como producto individual`);
      await applyActivePromo(currentItem);
      const simplePayload = mapMlItemToTn(currentItem);
      if (!DRY_RUN) {
        const tnProd = await tnApi.createProduct(simplePayload);
        await sleep(TN_DELAY_MS);
        saveTnProductPending(mlId, String(tnProd.id));
        saveToFile();
        console.log(`    → TN:${tnProd.id} creado (simple, ecom_link_pending=1)`);
      } else {
        console.log(`    → [DRY-RUN] crearía TN (simple)`);
      }
      stats.created++;
      return;
    }

    const coloresList = [...colorLabels.values()].join(', ');
    console.log(`    Creando grupo en TN: ${siblingItems.length} variantes → [${coloresList}]`);

    // 4. Crear el producto agrupado en TN
    if (!DRY_RUN) {
      const tnProduct   = await tnApi.createProduct(tnPayload);
      await sleep(TN_DELAY_MS);
      const tnProductId = String(tnProduct.id);

      // 5. Guardar TODOS los hermanos apuntando al mismo TN product
      for (const sibItem of siblingItems) {
        saveTnProductPending(sibItem.id, tnProductId, catalogProductId);
        saveCatalogGroupMember(catalogProductId, sibItem.id, colorLabels.get(sibItem.id));
      }
      saveToFile();

      console.log(`    → TN:${tnProductId} creado con ${siblingItems.length} variantes de color`);
    } else {
      console.log(`    → [DRY-RUN] crearía TN agrupado con ${siblingItems.length} variantes`);
    }

    stats.created++;
  } catch (err) {
    const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    console.error(`  [ERROR-GRUPO] ${mlId}: ${detail.slice(0, 250)}`);
    stats.errors++;
  }
}

// ---------------------------------------------------------------------------
// Phase B
// ---------------------------------------------------------------------------

async function phaseB_LinkPendingEcom() {
  const stats = { linked: 0, waiting: 0, errors: 0 };

  const pending = getPendingEcomLinks();
  console.log(`  ${pending.length} items con link pendiente`);
  if (pending.length === 0) return stats;

  for (const { ml_item_id, tn_product_id, catalog_product_id } of pending) {
    try {
      // Items agrupados (MLAU) → link a EcomExperts se hace manualmente
      if (catalog_product_id) {
        console.log(`  [GROUPED-SKIP-PHASE-B] ${ml_item_id} → TN:${tn_product_id} (grupo ${catalog_product_id}) — link manual`);
        continue;
      }

      await sleep(DELAY_MS);

      // ¿EcomExperts ya descubrió este producto TN?
      const listing = await getListingByTnProduct(tn_product_id);

      if (!listing?.id) {
        console.log(
          `  [WAITING] ${ml_item_id} → TN:${tn_product_id} — EcomExperts aún no sincronizó`
        );
        stats.waiting++;
        continue;
      }

      await sleep(DELAY_MS);

      // Obtener ERP products/variants y nubeMlId desde mlListings
      const { nubeMlId, erpLinks } = await getMlListingProducts(ml_item_id);
      await sleep(DELAY_MS);

      if (erpLinks.length === 0) {
        console.warn(
          `  [WARN] ${ml_item_id}: mlListings sin productos ERP — no se puede linkear`
        );
        stats.errors++;
        continue;
      }

      const erpSummary = erpLinks
        .map(l => `prod:${l.productId}${l.variantId ? `/var:${l.variantId}` : ''}`)
        .join(', ');

      if (!DRY_RUN) {
        await linkListingToErp(listing.id, erpLinks);
        await sleep(DELAY_MS);

        if (nubeMlId) {
          await assignAndApplyStockRule(nubeMlId);
          await sleep(DELAY_MS);
          console.log(
            `  [LINKED] ${ml_item_id} → TN:${tn_product_id} | listing:${listing.id} | erp:[${erpSummary}] | stock rule asignada`
          );
        } else {
          console.log(
            `  [LINKED] ${ml_item_id} → TN:${tn_product_id} | listing:${listing.id} | erp:[${erpSummary}] | ⚠ sin nubeMlId para stock rule`
          );
        }

        markEcomLinked(ml_item_id);
      } else {
        console.log(
          `  [DRY-RUN] ${ml_item_id} → linkearía listing:${listing.id} con [${erpSummary}] + stock rule`
        );
      }

      stats.linked++;
    } catch (err) {
      console.error(`  [ERROR] ${ml_item_id}: ${err.message.slice(0, 250)}`);
      stats.errors++;
    }
  }

  if (!DRY_RUN && stats.linked > 0) saveToFile();
  return stats;
}

// ---------------------------------------------------------------------------

main().catch(err => {
  console.error('[sync-new-flow] Error fatal:', err.message);
  process.exit(1);
});
