'use client';
import { useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, Search, Tag, X, Layers, Package, DollarSign, SlidersHorizontal, Image as ImageIcon, Truck, ListOrdered, GripVertical } from 'lucide-react';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { api } from '@/lib/client';
import { useToast } from '@/components/Toast';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { PageHeader } from '@/components/PageHeader';
import { Field, Empty } from '@/components/ui';
import { Spinner } from '@/components/Loading';
import { money } from '@/lib/format';
import { STANDARD_COLORS } from '@/lib/constants';
import type { Product, ProductOptionGroup, ProductSaleVariant } from '@/lib/types';

interface Draft { name: string; unit_price: string; units_per_package: string; unit_name: string; package_name: string; description: string; image: string; desi: string; options: ProductOptionGroup[]; sale_variants: ProductSaleVariant[]; active: boolean }
type EditorTab = 'details' | 'pricing' | 'options';
const EMPTY: Draft = { name: '', unit_price: '', units_per_package: '1', unit_name: 'adet', package_name: 'adet', description: '', image: '', desi: '0', options: [], sale_variants: [], active: true };
const toDraft = (p: Product): Draft => ({ name: p.name, unit_price: p.unit_price != null ? String(p.unit_price) : '', units_per_package: String(p.units_per_package || 1), unit_name: p.unit_name || 'adet', package_name: p.package_name || 'adet', description: p.description || '', image: p.image || '', desi: String(p.desi ?? 0), options: p.options || [], sale_variants: p.sale_variants || [], active: p.active !== 0 });
const optionsText = (p: Product) => (p.options || []).map((group) => `${group.name}: ${group.values.map((value) => `${value}${group.price_adjustments?.[value] ? ` (+${money(group.price_adjustments[value])})` : ''}`).join(', ')}`).join(' · ');
const saleVariantsText = (p: Product) => (p.sale_variants || []).map((variant) => `${variant.label}: ${money(variant.price)}`).join(' · ');
const fmtDesi = (d: number | null | undefined) => (d ? String(d).replace('.', ',') : '0');
const norm = (s: string | null | undefined) => (s || '').toLocaleLowerCase('tr');
const byName = (a: Product, b: Product) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'tr');

function SortableProductRow({ product, index }: { product: Product; index: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: product.id });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 1 : undefined }} className={`flex items-center gap-3 rounded-xl border bg-white p-3 ${isDragging ? 'border-primary/50 opacity-70 shadow-lg' : 'border-neutral-200'}`}>
      <span className="w-7 shrink-0 text-center text-sm font-semibold text-neutral-400">{index + 1}</span>
      <button type="button" {...attributes} {...listeners} className="touch-none rounded-lg p-2 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700" aria-label={`${product.name} ürününü sürükleyerek sırala`}>
        <GripVertical className="h-5 w-5" />
      </button>
      {product.image ? <img src={product.image} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-neutral-200 object-cover" /> : <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-neutral-50 text-lg">🎨</div>}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-neutral-900">{product.name}</p>
        <p className="truncate text-xs text-neutral-500">{product.description || (product.active ? 'Aktif ürün' : 'Pasif ürün')}</p>
      </div>
      <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${product.active ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-500'}`}>{product.active ? 'Aktif' : 'Pasif'}</span>
    </div>
  );
}

export function ProductsClient({ initial }: { initial: Product[] }) {
  const { toast, fail } = useToast();
  const [list, setList] = useState<Product[]>(initial);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editorTab, setEditorTab] = useState<EditorTab>('details');
  const [busy, setBusy] = useState(false);
  const [sorting, setSorting] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortDraft, setSortDraft] = useState<Product[]>([]);
  const [del, setDel] = useState<Product | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const shown = useMemo(() => {
    const t = norm(q.trim());
    return t ? list.filter((p) => norm(p.name).includes(t) || norm(p.description).includes(t)) : list;
  }, [list, q]);

  const openNew = () => { setDraft(EMPTY); setEditorTab('details'); setEditing('new'); };
  const openEdit = (p: Product) => { setDraft(toDraft(p)); setEditorTab('details'); setEditing(p); };
  const close = () => { if (!busy) setEditing(null); };

  const save = async () => {
    if (!draft.name.trim()) return toast('Ürün adı gerekli', 'err');
    const invalidGroup = draft.options.find((group) => !group.name.trim() || !group.values.length);
    if (invalidGroup) { setEditorTab('options'); return toast('Her varyasyon özelliğine bir ad ve en az bir değer ekleyin', 'err'); }
    const groupNames = draft.options.map((group) => group.name.trim().toLocaleLowerCase('tr'));
    if (new Set(groupNames).size !== groupNames.length) { setEditorTab('options'); return toast('Varyasyon özellik adları birbirinden farklı olmalı', 'err'); }
    if (draft.sale_variants.some((variant) => !variant.label.trim() || !variant.package_name.trim() || !Number.isFinite(variant.price) || variant.price < 0 || !Number.isInteger(variant.units_per_package) || variant.units_per_package < 1)) { setEditorTab('pricing'); return toast('Her satış seçeneğinin adı, fiyatı, miktarı ve satış birimi tamamlanmalı', 'err'); }
    const saleLabels = draft.sale_variants.map((variant) => variant.label.trim().toLocaleLowerCase('tr'));
    if (new Set(saleLabels).size !== saleLabels.length) { setEditorTab('pricing'); return toast('Satış seçeneği adları birbirinden farklı olmalı', 'err'); }
    setBusy(true);
    const payload = { name: draft.name, unit_price: draft.unit_price.trim() === '' ? null : draft.unit_price, units_per_package: draft.units_per_package, unit_name: draft.unit_name, package_name: draft.package_name, description: draft.description, image: draft.image, desi: draft.desi.trim() === '' ? 0 : draft.desi, options: draft.options, sale_variants: draft.sale_variants, active: draft.active };
    try {
      if (editing === 'new') {
        const p = await api.post<Product>('/api/products', payload);
        setList([...list, p].sort(byName));
        toast('Ürün eklendi', 'ok');
      } else if (editing) {
        const p = await api.put<Product>(`/api/products/${editing.id}`, payload);
        setList(list.map((x) => (x.id === p.id ? p : x)).sort(byName));
        toast('Ürün güncellendi', 'ok');
      }
      setEditing(null);
    } catch (e) { fail(e); }
    setBusy(false);
  };

  const toggle = async (p: Product) => {
    try {
      const r = await api.put<Product>(`/api/products/${p.id}`, { active: p.active === 0 });
      setList(list.map((x) => (x.id === r.id ? r : x)));
    } catch (e) { fail(e); }
  };

  const remove = async () => {
    if (!del) return;
    setBusy(true);
    try {
      await api.del(`/api/products/${del.id}`);
      setList(list.filter((x) => x.id !== del.id));
      toast('Ürün silindi', 'ok');
      setDel(null);
    } catch (e) { fail(e); }
    setBusy(false);
  };

  const openSort = () => { setSortDraft([...list]); setSortOpen(true); };
  const closeSort = () => { if (!sorting) setSortOpen(false); };
  const handleSortEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setSortDraft((items) => {
      const from = items.findIndex((item) => item.id === Number(active.id));
      const to = items.findIndex((item) => item.id === Number(over.id));
      return from < 0 || to < 0 ? items : arrayMove(items, from, to);
    });
  };
  const sortChanged = sortDraft.some((item, index) => item.id !== list[index]?.id);
  const saveSort = async () => {
    if (!sortChanged) { setSortOpen(false); return; }
    setSorting(true);
    try {
      await api.put('/api/products/reorder', { product_ids: sortDraft.map((item) => item.id) });
      setList(sortDraft.map((item, sort_order) => ({ ...item, sort_order })));
      setSortOpen(false);
      toast('Ürün sırası kaydedildi', 'ok');
    } catch (e) { fail(e); }
    setSorting(false);
  };

  const activePill = (p: Product) => (
    <button onClick={() => toggle(p)} title={p.active ? 'Pasife al (sipariş formunda önerilmez)' : 'Aktife al'} className={`rounded-full px-2 py-0.5 text-xs font-medium ${p.active ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'}`}>
      {p.active ? 'Aktif' : 'Pasif'}
    </button>
  );
  const emptyState = <Empty icon={<Tag className="mx-auto h-8 w-8 text-neutral-300" />} title={q ? 'Eşleşen ürün yok' : 'Henüz ürün tanımlanmadı'} text={q ? undefined : 'Sık sattığınız ürünleri ekleyin; sipariş oluştururken listeden seçersiniz.'} action={q ? undefined : <button onClick={openNew} className="btn btn-primary"><Plus className="h-4 w-4" />Ürün ekle</button>} />;

  return (
    <>
      <PageHeader title="Ürünler" info="Sipariş formunda önce görünmesini istediğiniz ürünleri ‘Ürünleri sırala’ penceresinden sürükleyip bırakın." subtitle={`${list.length} ürün · ${list.filter((p) => p.active).length} aktif`} actions={<div className="flex flex-wrap gap-2"><button onClick={openSort} className="btn"><ListOrdered className="h-4 w-4" />Ürünleri sırala</button><button onClick={openNew} className="btn btn-primary"><Plus className="h-4 w-4" />Ürün Ekle</button></div>} />
      <div className="mb-4">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ürün adı, açıklama…" className="input pl-9 pr-8" />
          {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400" aria-label="Temizle"><X className="h-4 w-4" /></button>}
        </div>
      </div>

      {/* Mobil: kartlar */}
      <div className="space-y-3 md:hidden">
        {shown.map((p) => (
          <div key={p.id} className={`card px-4 py-3 ${p.active ? '' : 'opacity-70'}`}>
            <div className="flex items-start justify-between gap-3">
              {p.image ? <img src={p.image} alt="" className="h-12 w-12 shrink-0 rounded-md border border-neutral-200 object-cover" /> : <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-lg">🎨</div>}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-neutral-500">{p.description || '—'}</p>
                {optionsText(p) && <p className="text-xs text-primary-text">Seçenekler: {optionsText(p)}</p>}
                {saleVariantsText(p) && <p className="text-xs text-primary-text">Satış fiyatları: {saleVariantsText(p)}</p>}
                <p className="text-xs text-neutral-500">Desi: {fmtDesi(p.desi)}</p>
              </div>
                <p className="shrink-0 text-right font-semibold">{p.unit_price != null ? <>{money(p.unit_price)}<span className="font-normal text-neutral-500"> / {p.unit_name}</span></> : <span className="font-normal text-neutral-400">fiyat yok</span>}{p.units_per_package > 1 && <span className="block text-xs font-normal text-neutral-500">{p.units_per_package} {p.unit_name} / {p.package_name} · paket {p.price != null ? money(p.price) : 'fiyat yok'}</span>}</p>
            </div>
            <div className="mt-3 flex items-center gap-2">
              {activePill(p)}
              <button onClick={() => openEdit(p)} className="btn btn-xs ml-auto"><Pencil className="h-3 w-3" />Düzenle</button>
              <button onClick={() => setDel(p)} className="btn btn-xs btn-danger" aria-label="Sil"><Trash2 className="h-3 w-3" /></button>
            </div>
          </div>
        ))}
        {!shown.length && <div className="card">{emptyState}</div>}
      </div>

      {/* Masaüstü: tablo */}
      <div className="card hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead><tr><th className="th">Ürün</th><th className="th text-right">Fiyat</th><th className="th text-right">Desi</th><th className="th">Durum</th><th className="th w-40" /></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className={p.active ? '' : 'opacity-60'}>
                  <td className="td">
                    <div className="flex items-center gap-3">
                      {p.image ? <img src={p.image} alt="" className="h-9 w-9 shrink-0 rounded-md border border-neutral-200 object-cover" /> : <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-base">🎨</div>}
                      <div className="min-w-0"><p className="font-medium">{p.name}</p>{p.description && <p className="max-w-md truncate text-xs text-neutral-500">{p.description}</p>}{optionsText(p) && <p className="max-w-md truncate text-xs text-primary-text">Seçenekler: {optionsText(p)}</p>}{saleVariantsText(p) && <p className="max-w-md truncate text-xs text-primary-text">Satış fiyatları: {saleVariantsText(p)}</p>}</div>
                    </div>
                  </td>
                  <td className="td text-right"><span className="font-medium">{p.unit_price != null ? `${money(p.unit_price)} / ${p.unit_name}` : <span className="font-normal text-neutral-400">—</span>}</span>{p.units_per_package > 1 && <span className="block text-xs font-normal text-neutral-500">{p.units_per_package} {p.unit_name} / {p.package_name} · {p.price != null ? money(p.price) : '—'}</span>}</td>
                  <td className="td text-right text-neutral-600">{fmtDesi(p.desi)}</td>
                  <td className="td">{activePill(p)}</td>
                  <td className="td">
                    <div className="flex justify-end gap-1.5">
                      <button onClick={() => openEdit(p)} className="btn btn-xs"><Pencil className="h-3 w-3" />Düzenle</button>
                      <button onClick={() => setDel(p)} className="btn btn-xs btn-danger" aria-label="Sil"><Trash2 className="h-3 w-3" /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={5} className="td">{emptyState}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={sortOpen} onClose={closeSort} title="Ürün sıralamasını düzenle" wide
        footer={<><button className="btn" onClick={closeSort} disabled={sorting}>Vazgeç</button><button className="btn btn-primary min-w-32" onClick={saveSort} disabled={sorting || !sortChanged}>{sorting && <Spinner />}Sıralamayı kaydet</button></>}>
        <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-sm text-blue-900">
          Ürünleri tutma simgesinden sürükleyip bırakın. Listenin üstündeki aktif ürünler, sipariş oluştururken önce önerilir. Kaydetmeden önce değişiklikler uygulanmaz.
        </div>
        {sortDraft.length ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleSortEnd}>
            <SortableContext items={sortDraft.map((product) => product.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-2">
                {sortDraft.map((product, index) => <SortableProductRow key={product.id} product={product} index={index} />)}
              </div>
            </SortableContext>
          </DndContext>
        ) : <p className="py-10 text-center text-sm text-neutral-500">Sıralanacak ürün yok.</p>}
      </Modal>

      <Modal open={editing !== null} onClose={close} title={editing === 'new' ? 'Yeni ürün' : 'Ürünü düzenle'} wide
        footer={<><button className="btn" onClick={close} disabled={busy}>Vazgeç</button><button className="btn btn-primary min-w-36" onClick={save} disabled={busy}>{busy && <Spinner />}{editing === 'new' ? 'Ürünü ekle' : 'Değişiklikleri kaydet'}</button></>}>
        <div className="space-y-5">
          <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-primary/10 via-primary/5 to-transparent p-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-primary shadow-sm"><Package className="h-5 w-5" /></div>
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-neutral-900">{draft.name.trim() || 'Yeni ürün tanımı'}</p><p className="mt-0.5 text-xs text-neutral-500">Ürün bilgilerini bölümler halinde düzenleyin.</p></div>
            <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${draft.active ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-200 text-neutral-600'}`}>{draft.active ? 'Aktif' : 'Pasif'}</span>
          </div>

          <div role="tablist" aria-label="Ürün düzenleme bölümleri" className="grid grid-cols-3 gap-1 rounded-xl bg-neutral-100 p-1">
            {([
              { id: 'details', label: 'Temel bilgiler', short: 'Temel', icon: Package },
              { id: 'pricing', label: 'Fiyatlandırma', short: 'Fiyat', icon: DollarSign },
              { id: 'options', label: 'Varyasyonlar', short: 'Seçenekler', icon: SlidersHorizontal },
            ] as const).map(({ id, label, short, icon: Icon }) => {
              const selected = editorTab === id;
              const count = id === 'pricing' ? draft.sale_variants.length : id === 'options' ? draft.options.length : 0;
              return <button key={id} type="button" role="tab" aria-selected={selected} aria-controls={`product-panel-${id}`} onClick={() => setEditorTab(id)} className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium transition sm:text-sm ${selected ? 'bg-white text-primary-text shadow-sm' : 'text-neutral-500 hover:bg-white/60 hover:text-neutral-800'}`}><Icon className="h-4 w-4 shrink-0" /><span className="truncate sm:hidden">{short}</span><span className="hidden truncate sm:inline">{label}</span>{count > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${selected ? 'bg-primary/10 text-primary-text' : 'bg-neutral-200 text-neutral-600'}`}>{count}</span>}</button>;
            })}
          </div>

          {editorTab === 'details' && <section id="product-panel-details" role="tabpanel" className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Ürün adı *" className="sm:col-span-2"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="input" placeholder="Örn. Yapışkanlı jelatin" autoFocus /></Field>
              <Field label="Açıklama" className="sm:col-span-2"><textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="input min-h-24 resize-y" placeholder="Ürünle ilgili kısa notlar…" /></Field>
              <Field label={<span className="flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5" />Görsel adresi</span>} hint="İsteğe bağlı ürün görseli URL'si." className="sm:col-span-2"><input value={draft.image} onChange={(e) => setDraft({ ...draft, image: e.target.value })} className="input" placeholder="https://…/urun.jpg" /></Field>
            </div>
            <div className="grid gap-4 rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 sm:grid-cols-2">
              <Field label={<span className="flex items-center gap-1.5"><Truck className="h-3.5 w-3.5" />Desi</span>} hint="Kargo hesaplamasında kullanılır."><input value={draft.desi} onChange={(e) => setDraft({ ...draft, desi: e.target.value })} inputMode="decimal" className="input bg-white" placeholder="0" /></Field>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-3 py-2.5"><div><p className="text-sm font-medium text-neutral-800">Ürün durumu</p><p className="text-xs text-neutral-500">Sipariş formunda önerilsin</p></div><button type="button" role="switch" aria-checked={draft.active} onClick={() => setDraft({ ...draft, active: !draft.active })} className={`relative h-6 w-11 shrink-0 rounded-full transition ${draft.active ? 'bg-emerald-500' : 'bg-neutral-300'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${draft.active ? 'left-[22px]' : 'left-0.5'}`} /></button></div>
            </div>
          </section>}

          {editorTab === 'pricing' && <section id="product-panel-pricing" role="tabpanel" className="space-y-5">
            <div className="rounded-xl border border-neutral-200 p-4">
              <div className="mb-4"><h3 className="text-sm font-semibold">Standart fiyat</h3><p className="mt-1 text-xs text-neutral-500">Tek fiyatlı ürünlerde kullanılır. Birden fazla satış biçimi varsa aşağıda seçenek ekleyin.</p></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={`Birim fiyatı (₺ / ${draft.unit_name || 'adet'})`}><input value={draft.unit_price} onChange={(e) => setDraft({ ...draft, unit_price: e.target.value })} inputMode="decimal" className="input" placeholder="0,00" /></Field>
                <Field label="Paketteki baz miktar" hint="Tekli satışta 1 bırakın."><input value={draft.units_per_package} onChange={(e) => { const value = e.target.value; const size = Number(value); const package_name = draft.package_name === 'adet' && size > 1 ? 'paket' : draft.package_name === 'paket' && size === 1 ? 'adet' : draft.package_name; setDraft({ ...draft, units_per_package: value, package_name }); }} inputMode="numeric" className="input" placeholder="1" /></Field>
                <Field label="Baz birim adı" hint="Örn. adet, metre, gram"><input value={draft.unit_name} onChange={(e) => setDraft({ ...draft, unit_name: e.target.value })} className="input" placeholder="adet" /></Field>
                <Field label="Standart satış birimi" hint="Örn. paket, kutu, koli"><input value={draft.package_name} onChange={(e) => setDraft({ ...draft, package_name: e.target.value })} className="input" placeholder="adet" /></Field>
              </div>
              <div className="mt-4 flex items-center justify-between rounded-lg bg-neutral-50 px-3 py-2 text-xs"><span className="text-neutral-500">Paket fiyatı önizleme</span><strong className="text-sm text-neutral-800">{draft.unit_price.trim() && Number(draft.units_per_package) > 0 ? money(Math.round((Number(draft.unit_price.replace(',', '.')) || 0) * Number(draft.units_per_package) * 100) / 100) : 'Birim fiyat girilmedi'}</strong></div>
            </div>

            <div className="rounded-xl border border-primary/20 bg-primary/[0.03] p-4">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="flex items-center gap-2 text-sm font-semibold"><DollarSign className="h-4 w-4 text-primary" />Satış seçenekleri</h3><p className="mt-1 max-w-xl text-xs leading-relaxed text-neutral-500">Adet, farklı gramaj veya paketler için ayrı fiyat ve stok dönüşümü tanımlayın. Baz birim: <strong>{draft.unit_name || 'birim'}</strong>.</p></div>
                <button type="button" onClick={() => setDraft({ ...draft, sale_variants: [...draft.sale_variants, { key: globalThis.crypto?.randomUUID?.() || `sale-${Date.now()}-${draft.sale_variants.length}`, label: '', price: 0, units_per_package: 1, package_name: '', sku: '' }] })} className="btn btn-sm border-primary/30 text-primary-text hover:bg-white"><Plus className="h-3.5 w-3.5" />Seçenek ekle</button>
              </div>
              {draft.sale_variants.length ? <div className="space-y-3">{draft.sale_variants.map((variant, index) => <SaleVariantEditor key={variant.key} variant={variant} baseUnit={draft.unit_name || 'birim'} onChange={(next) => setDraft({ ...draft, sale_variants: draft.sale_variants.map((item, i) => i === index ? next : item) })} onRemove={() => setDraft({ ...draft, sale_variants: draft.sale_variants.filter((_, i) => i !== index) })} />)}</div> : <button type="button" onClick={() => setDraft({ ...draft, sale_variants: [...draft.sale_variants, { key: globalThis.crypto?.randomUUID?.() || `sale-${Date.now()}`, label: '', price: 0, units_per_package: 1, package_name: '', sku: '' }] })} className="flex w-full flex-col items-center rounded-xl border border-dashed border-primary/30 bg-white/70 px-4 py-7 text-center transition hover:border-primary/60 hover:bg-white"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary-text"><Plus className="h-5 w-5" /></span><span className="mt-2 text-sm font-medium text-neutral-800">İlk satış seçeneğini ekleyin</span><span className="mt-1 text-xs text-neutral-500">Örn. Adet 2 ₺ · 250 gr 58 ₺ · 500 gr 115 ₺</span></button>}
            </div>
          </section>}

          {editorTab === 'options' && <section id="product-panel-options" role="tabpanel" className="space-y-4">
            <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-4"><h3 className="text-sm font-semibold text-blue-950">Ölçü, renk ve beden seçenekleri</h3><p className="mt-1 text-xs leading-relaxed text-blue-900/70">Bunlar siparişte ayrıca seçilir. Örnek: Ölçü için 10x25, 13x25, 15x25… Fiyat ölçüye göre değişiyorsa her ölçü-satış biçimi birleşimini satış seçeneği olarak tanımlayın.</p></div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="text-sm font-semibold">Ürün özellikleri</h3><p className="mt-1 text-xs text-neutral-500">En fazla 10 özellik grubu ekleyebilirsiniz.</p></div>
              <div className="flex gap-2">
                <button type="button" onClick={() => { const colors: ProductOptionGroup = { name: 'Renk', values: STANDARD_COLORS }; const exists = draft.options.some((group) => group.name.toLocaleLowerCase('tr') === 'renk'); setDraft({ ...draft, options: exists ? draft.options.map((group) => group.name.toLocaleLowerCase('tr') === 'renk' ? colors : group) : [...draft.options, colors] }); }} className="btn btn-sm">Renk şablonu</button>
                <button type="button" onClick={() => setDraft({ ...draft, options: [...draft.options, { name: 'Yeni özellik', values: [] }] })} disabled={draft.options.length >= 10} className="btn btn-sm"><Plus className="h-3.5 w-3.5" />Özellik ekle</button>
              </div>
            </div>
            {draft.options.length ? <div className="space-y-3">{draft.options.map((group, index) => <OptionGroupEditor key={index} group={group} onChange={(next) => setDraft({ ...draft, options: draft.options.map((item, i) => i === index ? next : item) })} onRemove={() => setDraft({ ...draft, options: draft.options.filter((_, i) => i !== index) })} />)}</div> : <button type="button" onClick={() => setDraft({ ...draft, options: [{ name: 'Ölçü', values: [] }] })} className="flex w-full flex-col items-center rounded-xl border border-dashed border-neutral-300 px-4 py-8 text-center transition hover:border-primary/50 hover:bg-neutral-50"><span className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-500"><Layers className="h-5 w-5" /></span><span className="mt-2 text-sm font-medium text-neutral-800">Özellik ekleyerek başlayın</span><span className="mt-1 text-xs text-neutral-500">Örn. Ölçü: 10x25, 13x25, 15x25</span></button>}
          </section>}
        </div>
      </Modal>
      <ConfirmDialog open={Boolean(del)} text={del ? `"${del.name}" silinsin mi? Eski siparişlerdeki satırlar etkilenmez.` : ''} okLabel="Sil" danger busy={busy} onCancel={() => setDel(null)} onConfirm={remove} />
    </>
  );
}

function SaleVariantEditor({ variant, baseUnit, onChange, onRemove }: { variant: ProductSaleVariant; baseUnit: string; onChange: (variant: ProductSaleVariant) => void; onRemove: () => void }) {
  return (
    <div className="grid gap-2 rounded-lg border border-neutral-200 bg-white p-3 sm:grid-cols-2">
      <Field label="Seçenek adı *" hint="Örn. 250 gr, 500 gr, Adet"><input value={variant.label} onChange={(e) => onChange({ ...variant, label: e.target.value })} className="input" maxLength={80} /></Field>
      <Field label="Satış fiyatı (₺) *"><input value={String(variant.price).replace('.', ',')} onChange={(e) => onChange({ ...variant, price: Number(e.target.value.replace(',', '.')) || 0 })} inputMode="decimal" className="input" /></Field>
      <Field label={`Stok birimi miktarı (${baseUnit}) *`} hint="Bu satış seçeneğinin stoktan düşeceği baz miktar."><input value={variant.units_per_package} onChange={(e) => onChange({ ...variant, units_per_package: Math.max(1, Number.parseInt(e.target.value, 10) || 1) })} inputMode="numeric" className="input" /></Field>
      <Field label="Satış birimi adı *" hint="Sipariş satırında adet/paket olarak görünür."><div className="flex gap-2"><input value={variant.package_name} onChange={(e) => onChange({ ...variant, package_name: e.target.value })} className="input" maxLength={24} /><button type="button" onClick={onRemove} className="btn btn-danger shrink-0" aria-label={`${variant.label || 'Satış seçeneği'} sil`}><Trash2 className="h-4 w-4" /></button></div></Field>
      <Field label="SKU (isteğe bağlı)" className="sm:col-span-2"><input value={variant.sku} onChange={(e) => onChange({ ...variant, sku: e.target.value })} className="input" maxLength={64} placeholder="Örn. JEL-250" /></Field>
    </div>
  );
}

function OptionGroupEditor({ group, onChange, onRemove }: { group: ProductOptionGroup; onChange: (group: ProductOptionGroup) => void; onRemove: () => void }) {
  const [valueDraft, setValueDraft] = useState('');
  const addValues = (input: string) => {
    const additions = input.split(/[,\n;]/).map((value) => value.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!additions.length) return;
    const values = [...group.values];
    for (const value of additions) if (!values.some((existing) => existing.toLocaleLowerCase('tr') === value.toLocaleLowerCase('tr'))) values.push(value.slice(0, 40));
    onChange({ ...group, values });
    setValueDraft('');
  };
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1"><label className="label">Özellik adı</label><input value={group.name} onChange={(e) => onChange({ ...group, name: e.target.value })} className="input" placeholder="Örn. Renk, Beden, Ölçü" maxLength={40} /></div>
        <button type="button" onClick={onRemove} className="mt-5 rounded-md p-2 text-neutral-400 hover:bg-red-50 hover:text-red-600" aria-label={`${group.name} özelliğini kaldır`} title="Özelliği kaldır"><X className="h-4 w-4" /></button>
      </div>
      <label className="label mt-3">Değerler</label>
      {group.values.length > 0 && <div className="mb-2 space-y-1.5">{group.values.map((value, index) => <div key={`${value}-${index}`} className="grid grid-cols-[minmax(0,1fr)_112px_32px] items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2">
        <span className="truncate text-sm font-medium text-neutral-800">{value}</span>
        <label className="relative"><span className="sr-only">{value} ek ücreti</span><input value={group.price_adjustments?.[value] ?? ''} onChange={(e) => {
          const adjustments = { ...group.price_adjustments };
          const raw = e.target.value;
          if (!raw.trim()) delete adjustments[value];
          else adjustments[value] = Math.max(0, Number(raw.replace(',', '.')) || 0);
          onChange({ ...group, price_adjustments: adjustments });
        }} inputMode="decimal" min="0" step="0.01" className="input py-1.5 pr-7 text-right text-xs" placeholder="Ek ücret" aria-label={`${value} ek ücreti`} /><span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-neutral-400">₺</span></label>
        <button type="button" onClick={() => {
          const adjustments = { ...group.price_adjustments };
          delete adjustments[value];
          onChange({ ...group, values: group.values.filter((_, i) => i !== index), price_adjustments: adjustments });
        }} className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-400 transition hover:bg-red-50 hover:text-red-600" aria-label={`${value} değerini kaldır`}><X className="h-4 w-4" /></button>
      </div>)}</div>}
      <div className="flex gap-2"><input value={valueDraft} onChange={(e) => setValueDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addValues(valueDraft); } }} className="input" placeholder="Değer yazın, Enter ile ekleyin" /><button type="button" onClick={() => addValues(valueDraft)} disabled={!valueDraft.trim()} className="btn btn-sm shrink-0"><Plus className="h-3.5 w-3.5" />Ekle</button></div>
      <p className="mt-1 text-xs leading-relaxed text-neutral-500">Birden fazla değeri virgülle ayırarak ekleyebilirsiniz. Ek ücret, siparişte seçildiğinde satış birimi başına fiyata eklenir.</p>
    </div>
  );
}
