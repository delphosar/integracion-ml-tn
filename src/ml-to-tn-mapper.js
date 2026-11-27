/**
 * Mapea un item de ML (tal como viene de la DB) al formato de producto TiendaNube.
 *
 * TN structure:
 * {
 *   name: { es: "..." },
 *   description: { es: "..." },
 *   attributes: [{ es: "Color" }, { es: "Talle" }],   // ejes de variación
 *   variants: [
 *     { price, stock, sku, values: [{ es: "Rojo" }, { es: "XL" }] }
 *   ],
 *   images: [{ src: "https://..." }]
 * }
 */
function mapMlItemToTn(item) {
  const variations = item.variations ?? [];
  const pictures   = item.pictures   ?? [];

  // --- Imágenes ---
  // Usamos secure_url si está, sino url
  const images = pictures
    .map((p) => ({ src: p.secure_url ?? p.url }))
    .filter((p) => p.src);

  // --- Helper: precios con soporte de precio promocional ---
  // Si ML tiene original_price → hay descuento activo:
  //   TN price             = original_price (precio regular/tachado)
  //   TN promotional_price = price (precio con descuento)
  // Si no hay original_price → precio normal, sin promoción.
  function buildPrices(sellingPrice, originalPrice) {
    if (originalPrice && originalPrice > sellingPrice) {
      return {
        price:             String(originalPrice),
        promotional_price: String(sellingPrice),
      };
    }
    return { price: String(sellingPrice ?? 0) };
  }

  // --- Producto sin variaciones ---
  if (variations.length === 0) {
    return {
      name:        { es: item.title },
      description: { es: item.description ?? '' },
      images,
      variants: [
        {
          ...buildPrices(item.price, item.original_price),
          stock:           item.available_quantity ?? 0,
          sku:             item.id,                    // ID de ML como SKU
          inventory_management: 'default',
        },
      ],
    };
  }

  // --- Producto con variaciones ---

  // 1. Extraer los ejes de variación (ej: ["Color del colchón"])
  //    TN soporta máximo 3 atributos de variación
  const MAX_ATTRS = 3;
  const attributeNames = (variations[0].attribute_combinations ?? [])
    .map((c) => c.name)
    .slice(0, MAX_ATTRS);

  const attributes = attributeNames.map((name) => ({ es: name }));

  // 2. Construir cada variant de TN
  // original_price en ML vive a nivel del item, no de la variación.
  // Si la variación tiene el mismo precio que el item, usamos original_price directo
  // para evitar diferencias de redondeo. Solo calculamos por ratio cuando el precio
  // de la variación difiere del item (ej: distintos talles con distinto precio base).
  function computeVarOriginal(varPrice) {
    if (!item.original_price || item.original_price <= item.price) return null;
    if (varPrice === item.price) return item.original_price;
    const ratio = item.original_price / item.price;
    return Math.round(varPrice * ratio * 100) / 100;
  }

  const variants = variations.map((v) => {
    // values en el mismo orden que attributes (máximo MAX_ATTRS)
    const values = (v.attribute_combinations ?? [])
      .slice(0, MAX_ATTRS)
      .map((c) => ({ es: c.value_name }));

    // Imágenes específicas de esta variación (referenciadas por picture_id)
    const variationImages = (v.picture_ids ?? [])
      .map((picId) => {
        const pic = pictures.find((p) => p.id === picId);
        return pic ? { src: pic.secure_url ?? pic.url } : null;
      })
      .filter(Boolean);

    const varSellingPrice = v.price ?? item.price ?? 0;
    const varOriginalPrice = computeVarOriginal(varSellingPrice);

    return {
      ...buildPrices(varSellingPrice, varOriginalPrice),
      stock:           v.available_quantity ?? 0,
      sku:             v.seller_custom_field ?? `${item.id}-${v.id}`,
      values,
      // Si la variación tiene imágenes propias las pasamos, sino TN usa las del producto
      ...(variationImages.length > 0 && { image: variationImages[0] }),
      inventory_management: 'default',
    };
  });

  return {
    name:        { es: item.title },
    description: { es: item.description ?? '' },
    attributes,
    variants,
    images,
  };
}

/**
 * Extrae el label de color de un item ML.
 * Prioridad 1: atributo COLOR o MAIN_COLOR (o nombre que contenga "color")
 * Prioridad 2: título completo del item (fallback)
 */
function extractColorLabel(item) {
  const colorAttr = (item.attributes ?? []).find(a =>
    ['COLOR', 'MAIN_COLOR'].includes((a.id ?? '').toUpperCase()) ||
    (a.name ?? '').toLowerCase().includes('color')
  );
  if (colorAttr?.value_name) return colorAttr.value_name;
  return item.title;
}

/**
 * Mapea un grupo de items ML (hermanos de color) a un único producto TN con variantes.
 *
 * @param {object[]} items       - Array de items ML completos (todos los hermanos activos)
 * @param {Map<string,string>} colorLabels - Map<mlItemId, colorLabel>
 * @returns {object|null} Payload TN, o null si algún hermano tiene variations propias
 *                        (el caller debe caer al flujo simple 1 TN por MLA)
 */
function mapMlGroupToTn(items, colorLabels) {
  if (!items?.length) throw new Error('mapMlGroupToTn: items array is empty');

  // Detectar si algún hermano tiene variations propias (ej: tallas)
  for (const item of items) {
    if (item.variations?.length) {
      console.warn(`[GROUPED-WARN] ${item.id} tiene ${item.variations.length} variation(s) propia(s) — cayendo a flujo simple`);
      return null;
    }
  }

  const baseItem = items[0];

  // Recolectar imágenes únicas de todos los hermanos
  const seenUrls = new Set();
  const images = [];
  for (const item of items) {
    for (const p of (item.pictures ?? [])) {
      const src = p.secure_url ?? p.url;
      if (src && !seenUrls.has(src)) {
        seenUrls.add(src);
        images.push({ src });
      }
    }
  }

  function buildPrices(sellingPrice, originalPrice) {
    if (originalPrice && originalPrice > sellingPrice) {
      return {
        price:             String(originalPrice),
        promotional_price: String(sellingPrice),
      };
    }
    return { price: String(sellingPrice ?? 0) };
  }

  const variants = items.map(item => {
    const colorLabel = colorLabels.get(item.id) ?? item.title;
    return {
      ...buildPrices(item.price, item.original_price),
      stock:                item.available_quantity ?? 0,
      sku:                  item.id, // ML ID como SKU
      values:               [{ es: colorLabel }],
      inventory_management: 'default',
    };
  });

  return {
    name:        { es: baseItem.title },
    description: { es: baseItem.description ?? '' },
    attributes:  [{ es: 'Color' }],
    variants,
    images,
  };
}

module.exports = { mapMlItemToTn, extractColorLabel, mapMlGroupToTn };
