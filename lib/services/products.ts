import * as db from '../db';
import { eq, ilike, or, type Where } from '../store';
import { httpError, now, pick, round2, toNumber } from '../utils';
import type { Product, ProductOptionGroup, ProductSaleVariant } from '../types';

/**
 * Ürün kataloğu: sipariş formunda satır eklerken buradan seçilir; ad ve fiyat satıra kopyalanır.
 * options (varyasyon grupları) DB'de options_json olarak saklanır; string listeler eski şemadan uyumluluk için desteklenir.
 */

const FIELDS = ['name', 'price', 'units_per_package', 'unit_price', 'unit_name', 'package_name', 'description', 'image', 'desi', 'options', 'sale_variants', 'active', 'sort_order', 'sku', 'inventory_enabled', 'low_stock_threshold'] as const;
const MAX_OPTION_GROUPS = 10;
const MAX_OPTION_VALUES = 100;
const validId = (id: number | string) => Number.isInteger(Number(id)) && Number(id) > 0;

/** Baz birim fiyatını satış paketine çevirir; para değerleri kuruş hassasiyetinde tutulur. */
export const packagePrice = (unitPrice: number, unitsPerPackage: number) => round2(unitPrice * unitsPerPackage);

/** Eski string listelerini tek bir "Seçenek" grubuna dönüştürür. */
export function parseProductOptions(input: unknown): ProductOptionGroup[] {
  const legacyValues = (value: unknown): string[] => {
    const raw: unknown[] = Array.isArray(value) ? value : String(value ?? '').split(/[,\n;]/);
    const values: string[] = [];
    for (const item of raw) {
      const text = String(item ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (text && !values.some((x) => x.toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'))) values.push(text);
      if (values.length >= MAX_OPTION_VALUES) break;
    }
    return values;
  };

  if (typeof input === 'string') {
    const values = legacyValues(input);
    return values.length ? [{ name: 'Seçenek', values }] : [];
  }
  if (!Array.isArray(input) || !input.length) return [];
  if (input.every((item) => typeof item !== 'object' || item === null || Array.isArray(item))) {
    const values = legacyValues(input);
    return values.length ? [{ name: 'Seçenek', values }] : [];
  }

  const groups: ProductOptionGroup[] = [];
  let totalValues = 0;
  for (const raw of input.slice(0, MAX_OPTION_GROUPS)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const name = String(item.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name || groups.some((group) => group.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) continue;
    const values = legacyValues(item.values).slice(0, Math.max(0, MAX_OPTION_VALUES - totalValues));
    if (!values.length) continue;
    const rawAdjustments = item.price_adjustments && typeof item.price_adjustments === 'object' && !Array.isArray(item.price_adjustments)
      ? item.price_adjustments as Record<string, unknown> : {};
    const priceAdjustments: Record<string, number> = {};
    for (const value of values) {
      const sourceKey = Object.keys(rawAdjustments).find((key) => key.toLocaleLowerCase('tr') === value.toLocaleLowerCase('tr'));
      if (!sourceKey) continue;
      const adjustment = toNumber(rawAdjustments[sourceKey]);
      if (adjustment != null && Number.isFinite(adjustment) && adjustment > 0) priceAdjustments[value] = round2(adjustment);
    }
    groups.push({ name, values, ...(Object.keys(priceAdjustments).length ? { price_adjustments: priceAdjustments } : {}) });
    totalValues += values.length;
    if (totalValues >= MAX_OPTION_VALUES) break;
  }
  return groups;
}

function hydrate<T extends Record<string, unknown>>(row: T | null): Product | null {
  if (!row) return null;
  let options: ProductOptionGroup[] = [];
  try { options = parseProductOptions(JSON.parse((row.options_json as string) || '[]')); } catch { options = []; }
  let saleVariants: ProductSaleVariant[] = [];
  try {
    const raw = JSON.parse((row.sale_variants_json as string) || '[]');
    if (Array.isArray(raw)) saleVariants = raw.filter((v): v is ProductSaleVariant => Boolean(v && typeof v === 'object' && String(v.key || '').trim() && String(v.label || '').trim() && Number(v.price) >= 0 && Number(v.units_per_package) > 0));
  } catch { saleVariants = []; }
  const { options_json: _oj, sale_variants_json: _svj, ...rest } = row;
  const unitsPerPackage = Math.max(1, Number(rest.units_per_package) || 1);
  const packagePriceValue = rest.price == null ? null : Number(rest.price);
  const unitPrice = rest.unit_price == null
    ? packagePriceValue == null ? null : round2(packagePriceValue / unitsPerPackage)
    : Number(rest.unit_price);
  return {
    ...(rest as unknown as Product),
    price: packagePriceValue,
    units_per_package: unitsPerPackage,
    unit_price: unitPrice,
    unit_name: String(rest.unit_name || 'adet'),
    package_name: String(rest.package_name || (unitsPerPackage > 1 ? 'paket' : 'adet')),
    sku: String(rest.sku || ''),
    inventory_enabled: Number(rest.inventory_enabled) === 1 ? 1 : 0,
    stock_on_hand: Math.max(0, Number(rest.stock_on_hand) || 0),
    stock_reserved: Math.max(0, Number(rest.stock_reserved) || 0),
    low_stock_threshold: Math.max(0, Number(rest.low_stock_threshold) || 0),
    options,
    sale_variants: saleVariants,
  };
}

function clean(data: unknown): Record<string, unknown> {
  const d = pick(data as object, FIELDS);
  const out: Record<string, unknown> = {};
  if ('name' in d) {
    out.name = String(d.name || '').trim();
    if (!out.name) throw httpError(400, 'Ürün adı gerekli');
  }
  if ('description' in d) out.description = String(d.description || '').trim();
  if ('image' in d) out.image = String(d.image || '').trim();
  if ('desi' in d) {
    const v = toNumber(d.desi);
    if (v != null && (Number.isNaN(v) || v < 0)) throw httpError(400, 'Desi geçersiz');
    out.desi = v ?? 0;
  }
  if ('price' in d) {
    const v = toNumber(d.price);
    if (v != null && (Number.isNaN(v) || v < 0)) throw httpError(400, 'Fiyat geçersiz');
    out.price = v;
  }
  if ('units_per_package' in d) {
    const v = toNumber(d.units_per_package);
    if (v == null || !Number.isInteger(v) || v < 1 || v > 100000) throw httpError(400, 'Paket içi adet 1 veya daha büyük tam sayı olmalı');
    out.units_per_package = v;
  }
  if ('unit_price' in d) {
    const v = toNumber(d.unit_price);
    if (v != null && (Number.isNaN(v) || v < 0)) throw httpError(400, 'Birim fiyat geçersiz');
    out.unit_price = v == null ? null : round2(v);
  }
  if ('unit_name' in d) {
    const v = String(d.unit_name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!v) throw httpError(400, 'İç birim adı gerekli');
    out.unit_name = v;
  }
  if ('package_name' in d) {
    const v = String(d.package_name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!v) throw httpError(400, 'Satış birimi adı gerekli');
    out.package_name = v;
  }
  if ('options' in d) {
    if (Array.isArray(d.options)) {
      for (const rawGroup of d.options) {
        if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) continue;
        const group = rawGroup as Record<string, unknown>;
        const values = Array.isArray(group.values) ? group.values.map((value) => String(value).trim().toLocaleLowerCase('tr')) : [];
        const adjustments = group.price_adjustments && typeof group.price_adjustments === 'object' && !Array.isArray(group.price_adjustments)
          ? group.price_adjustments as Record<string, unknown> : {};
        for (const [value, rawAdjustment] of Object.entries(adjustments)) {
          if (!values.includes(value.trim().toLocaleLowerCase('tr')) || String(rawAdjustment ?? '').trim() === '') continue;
          const adjustment = toNumber(rawAdjustment);
          if (adjustment == null || !Number.isFinite(adjustment) || adjustment < 0) throw httpError(400, `"${value}" varyasyonu için ek ücret geçersiz`);
        }
      }
    }
    out.options_json = JSON.stringify(parseProductOptions(d.options));
  }
  if ('sale_variants' in d) {
    if (!Array.isArray(d.sale_variants) || d.sale_variants.length > 500) throw httpError(400, 'Satış seçenekleri geçersiz');
    const variants: ProductSaleVariant[] = [];
    for (const raw of d.sale_variants as unknown[]) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const item = raw as Record<string, unknown>;
      const key = String(item.key || '').trim().slice(0, 80);
      const label = String(item.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const price = toNumber(item.price);
      const units = toNumber(item.units_per_package);
      const packageName = String(item.package_name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
      const sku = String(item.sku || '').replace(/\s+/g, '').slice(0, 64);
      if (!key || !label || price == null || Number.isNaN(price) || price < 0 || units == null || Number.isNaN(units) || !Number.isInteger(units) || units < 1 || units > 100000 || !packageName) throw httpError(400, 'Her satış seçeneğinde ad, geçerli fiyat, paket miktarı ve satış birimi olmalı');
      if (variants.some((v) => v.key === key || v.label.toLocaleLowerCase('tr') === label.toLocaleLowerCase('tr'))) throw httpError(400, 'Satış seçeneği kimlikleri ve adları benzersiz olmalı');
      variants.push({ key, label, price: round2(price), units_per_package: units, package_name: packageName, sku });
    }
    out.sale_variants_json = JSON.stringify(variants);
  }
  if ('sku' in d) out.sku = String(d.sku || '').replace(/\s+/g, '').slice(0, 64);
  if ('inventory_enabled' in d) out.inventory_enabled = d.inventory_enabled === false || d.inventory_enabled === 0 || d.inventory_enabled === '0' ? 0 : 1;
  if ('low_stock_threshold' in d) {
    const v = toNumber(d.low_stock_threshold);
    if (v == null || Number.isNaN(v) || v < 0 || v > 100000000) throw httpError(400, 'Minimum stok miktarı geçersiz');
    out.low_stock_threshold = v;
  }
  if ('active' in d) out.active = d.active === false || d.active === 0 || d.active === '0' ? 0 : 1;
  if ('sort_order' in d) {
    const v = parseInt(String(d.sort_order), 10);
    out.sort_order = Number.isFinite(v) ? v : 0;
  }
  return out;
}

export async function get(id: number | string): Promise<Product | null> {
  if (!validId(id)) return null;
  const { rows } = await db.store().select<Record<string, unknown>>({ table: 'products', where: [eq('id', Number(id))], limit: 1 });
  return hydrate(rows[0] || null);
}

export async function list({ q, active }: { q?: string | null; active?: boolean | null } = {}): Promise<Product[]> {
  const where: Where[] = [];
  const like = q && String(q).trim() ? `%${String(q).trim()}%` : null;
  if (like) where.push(or([ilike('name', like), ilike('description', like)]));
  if (active != null) where.push(eq('active', active ? 1 : 0));
  const rows = await db.selectAll<Record<string, unknown>>({ table: 'products', where, order: [{ col: 'sort_order' }, { col: 'name' }] });
  return rows.map((r) => hydrate(r)!).filter(Boolean);
}

export async function create(data: unknown): Promise<Product> {
  const c = clean(data);
  if (!c.name) throw httpError(400, 'Ürün adı gerekli');
  const t = now();
  const sortOrder = 'sort_order' in c ? c.sort_order : Math.max(-1, ...(await db.selectAll<{ sort_order: number }>({ table: 'products', columns: ['sort_order'] })).map((product) => Number(product.sort_order) || 0)) + 1;
  const unitsPerPackage = Number(c.units_per_package ?? 1);
  const unitPrice = c.unit_price == null ? null : Number(c.unit_price);
  const price = unitPrice != null ? packagePrice(unitPrice, unitsPerPackage) : c.price ?? null;
  const row = await db.store().insert<Record<string, unknown>>('products', {
    name: c.name, price, units_per_package: unitsPerPackage, unit_price: unitPrice,
    unit_name: c.unit_name ?? 'adet', package_name: c.package_name ?? (unitsPerPackage > 1 ? 'paket' : 'adet'),
    description: c.description ?? '', image: c.image ?? '', desi: c.desi ?? 0, options_json: c.options_json ?? '[]', sale_variants_json: c.sale_variants_json ?? '[]',
    active: c.active ?? 1, sort_order: sortOrder, sku: c.sku ?? '', inventory_enabled: c.inventory_enabled ?? 0,
    stock_on_hand: 0, stock_reserved: 0, low_stock_threshold: c.low_stock_threshold ?? 0, created_at: t, updated_at: t,
  });
  return hydrate(row)!;
}

export async function update(id: number | string, data: unknown): Promise<Product> {
  const existing = await get(id);
  if (!existing) throw httpError(404, 'Ürün bulunamadı');
  const c = clean(data);
  if (!Object.keys(c).length) return existing;
  const changesPricing = 'units_per_package' in c || 'unit_price' in c || 'price' in c;
  if (changesPricing) {
    const unitsPerPackage = Number(c.units_per_package ?? existing.units_per_package);
    c.units_per_package = unitsPerPackage;
    if ('price' in c && !('unit_price' in c)) {
      // Eski istemciler price alanını satış/paket fiyatı olarak gönderir.
      const packagePriceValue = c.price as number | null;
      c.unit_price = packagePriceValue == null ? null : round2(packagePriceValue / unitsPerPackage);
    } else {
      const unitPrice = 'unit_price' in c ? c.unit_price as number | null : existing.unit_price;
      c.unit_price = unitPrice;
      c.price = unitPrice != null ? packagePrice(unitPrice, unitsPerPackage) : null;
    }
  }
  const rows = await db.store().update<Record<string, unknown>>('products', [eq('id', existing.id)], { ...c, updated_at: now() });
  return hydrate(rows[0] || null) || (await get(id))!;
}

/** Ürün kataloğundaki sıralamayı, verilen tam ürün listesine göre kaydeder. */
export async function reorder(input: unknown): Promise<Product[]> {
  if (!Array.isArray(input)) throw httpError(400, 'Ürün sıralaması geçersiz');
  const ids = input.map(Number);
  if (ids.some((id) => !Number.isInteger(id) || id < 1) || new Set(ids).size !== ids.length) throw httpError(400, 'Ürün sıralaması geçersiz');
  const current = await db.selectAll<{ id: number }>({ table: 'products', columns: ['id'] });
  if (ids.length !== current.length || ids.some((id) => !current.some((product) => Number(product.id) === id))) {
    throw httpError(400, 'Sıralama güncel ürün listesini içermeli');
  }
  const updatedAt = now();
  await Promise.all(ids.map((id, sortOrder) => db.store().update('products', [eq('id', id)], { sort_order: sortOrder, updated_at: updatedAt })));
  return list();
}

/** Siler. Eski siparişlerdeki satırlar etkilenmez (ad, fiyat ve seçenek satırda saklıdır). */
export async function remove(id: number | string): Promise<boolean> {
  const p = await get(id);
  if (!p) throw httpError(404, 'Ürün bulunamadı');
  await db.store().remove('products', [eq('id', p.id)]);
  return true;
}
