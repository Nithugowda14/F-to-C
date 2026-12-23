'use client';

import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate, formatInr } from '@/lib/api';

interface Category { _id: string; name: string; slug: string; isActive: boolean }
interface Product {
  _id: string;
  sku: string;
  name: string;
  unit: string;
  purchasePrice: number;
  mrp: number;
  sellingPrice: number;
  availableStock: number;
  lowStockThreshold: number;
  isActive: boolean;
  isFeatured: boolean;
  categoryId?: { name: string };
  images?: string[];
  description?: string;
}
interface Batch {
  _id: string;
  batchCode: string;
  productId?: { name: string; unit: string };
  initialQty: number;
  remainingQty: number;
  grade: string;
  expiresAt: string;
  status: string;
}

export default function InventoryPage() {
  const [tab, setTab] = useState<'products' | 'batches' | 'categories'>('products');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [showProdForm, setShowProdForm] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [editForm, setEditForm] = useState({ name: '', sellingPrice: 0, availableStock: 0, imageUrl: '' });
  const [msg, setMsg] = useState('');
  const [prodForm, setProdForm] = useState({
    sku: '',
    name: '',
    slug: '',
    categoryId: '',
    unit: 'kg',
    purchasePrice: 20,
    mrp: 45,
    sellingPrice: 36,
    availableStock: 0,
    lowStockThreshold: 10,
  });

  const load = async () => {
    const [p, c, b] = await Promise.all([
      apiRequest<Product[]>('/inventory/products'),
      apiRequest<Category[]>('/inventory/categories'),
      apiRequest<Batch[]>('/inventory/batches'),
    ]);
    setProducts(p || []);
    setCategories(c || []);
    setBatches(b || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const createProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/inventory/products', {
        method: 'POST',
        body: JSON.stringify({
          ...prodForm,
          purchasePrice: Number(prodForm.purchasePrice),
          mrp: Number(prodForm.mrp),
          sellingPrice: Number(prodForm.sellingPrice),
          availableStock: Number(prodForm.availableStock),
          lowStockThreshold: Number(prodForm.lowStockThreshold),
        }),
      });
      setMsg('Product added to catalog.');
      setShowProdForm(false);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to create product');
    }
  };

  const adjustStock = async (productId: string, type: 'wastage' | 'manual_add') => {
    const raw = window.prompt(`Enter ${type === 'wastage' ? 'wastage' : 'stock add'} quantity:`);
    const qty = Number(raw);
    if (!Number.isFinite(qty) || qty <= 0) return;
    await apiRequest('/inventory/adjustments', {
      method: 'POST',
      body: JSON.stringify({ productId, type, quantity: qty, reason: type === 'wastage' ? 'Warehouse spoilage' : 'Manual count correction' }),
    });
    setMsg('Stock adjusted & ledger recorded.');
    await load();
  };

  const openEditor = (product: Product) => {
    setEditing(product);
    setEditForm({
      name: product.name,
      sellingPrice: product.sellingPrice,
      availableStock: product.availableStock,
      imageUrl: product.images?.[0] ?? '',
    });
  };

  const saveProduct = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    try {
      await apiRequest(`/inventory/products/${editing._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          sellingPrice: Number(editForm.sellingPrice),
          availableStock: Number(editForm.availableStock),
          images: editForm.imageUrl.trim() ? [editForm.imageUrl.trim()] : [],
        }),
      });
      setEditing(null);
      setMsg('Product information saved.');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to save product');
    }
  };

  return (
    <AdminShell
      title="Catalog, Pricing &amp; Inventory"
      subtitle="Manage vegetable SKUs, margins, batch-wise FEFO stock & wastage"
      actions={
        <button type="button" onClick={() => setShowProdForm((v) => !v)} className="btn-primary">
          <Plus className="h-4 w-4" /> Add Vegetable SKU
        </button>
      }
    >
      <div className="mb-4 flex gap-2">
        {(['products', 'batches', 'categories'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={tab === t ? 'btn-primary capitalize' : 'btn-secondary capitalize'}>
            {t}
          </button>
        ))}
      </div>

      {msg && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{msg}</div>}

      {showProdForm && (
        <form onSubmit={createProduct} className="card mb-6 grid grid-cols-1 gap-3 p-5 md:grid-cols-4">
          <div><label className="label">SKU</label><input required className="input" placeholder="VEG-POT-02" value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} /></div>
          <div><label className="label">Name</label><input required className="input" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value, slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} /></div>
          <div><label className="label">Slug</label><input required className="input" value={prodForm.slug} onChange={(e) => setProdForm({ ...prodForm, slug: e.target.value })} /></div>
          <div>
            <label className="label">Category</label>
            <select required className="input" value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })}>
              <option value="">Select...</option>
              {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </select>
          </div>
          <div><label className="label">Cost ₹</label><input type="number" step="0.5" className="input" value={prodForm.purchasePrice} onChange={(e) => setProdForm({ ...prodForm, purchasePrice: Number(e.target.value) })} /></div>
          <div><label className="label">MRP ₹</label><input type="number" step="0.5" className="input" value={prodForm.mrp} onChange={(e) => setProdForm({ ...prodForm, mrp: Number(e.target.value) })} /></div>
          <div><label className="label">Selling Price ₹</label><input type="number" step="0.5" className="input" value={prodForm.sellingPrice} onChange={(e) => setProdForm({ ...prodForm, sellingPrice: Number(e.target.value) })} /></div>
          <div><label className="label">Opening Stock</label><input type="number" step="0.5" className="input" value={prodForm.availableStock} onChange={(e) => setProdForm({ ...prodForm, availableStock: Number(e.target.value) })} /></div>
          <div className="flex justify-end gap-2 md:col-span-4">
            <button type="button" className="btn-secondary" onClick={() => setShowProdForm(false)}>Cancel</button>
            <button type="submit" className="btn-primary">Create SKU</button>
          </div>
        </form>
      )}

      {editing && (
        <form onSubmit={saveProduct} className="glass-panel mb-6 grid grid-cols-1 gap-4 p-5 md:grid-cols-[160px_1fr]">
          <div className="flex aspect-square items-center justify-center overflow-hidden rounded-2xl bg-emerald-50">
            {editForm.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={editForm.imageUrl} alt={editForm.name} className="h-full w-full object-cover" />
            ) : (
              <span className="text-sm text-slate-400">Image preview</span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label">Product name</label>
              <input required className="input" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            </div>
            <div>
              <label className="label">Selling price</label>
              <input type="number" step="0.5" className="input" value={editForm.sellingPrice} onChange={(e) => setEditForm({ ...editForm, sellingPrice: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Available stock</label>
              <input type="number" step="0.5" className="input" value={editForm.availableStock} onChange={(e) => setEditForm({ ...editForm, availableStock: Number(e.target.value) })} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Product image URL</label>
              <input className="input" value={editForm.imageUrl} onChange={(e) => setEditForm({ ...editForm, imageUrl: e.target.value })} placeholder="https://..." />
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Save Changes</button>
            </div>
          </div>
        </form>
      )}

      {tab === 'products' && (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Product</th>
                <th className="th">Category</th>
                <th className="th">Pricing &amp; Margin</th>
                <th className="th">Available Stock</th>
                <th className="th">Status</th>
                <th className="th">Adjust</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const margin = p.sellingPrice > 0 ? Math.round(((p.sellingPrice - p.purchasePrice) / p.sellingPrice) * 100) : 0;
                const low = p.availableStock <= p.lowStockThreshold;
                return (
                  <tr key={p._id}>
                    <td className="td">
                      <div className="flex items-center gap-3">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-emerald-50">
                          {p.images?.[0] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.images[0]} alt={p.name} className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full items-center justify-center text-xs text-slate-400">No image</div>
                          )}
                        </div>
                        <div>
                          <p className="font-medium text-slate-900">{p.name}</p>
                          <p className="font-mono text-xs text-slate-400">{p.sku}</p>
                        </div>
                      </div>
                    </td>
                    <td className="td text-xs">{p.categoryId?.name ?? '—'}</td>
                    <td className="td text-xs">
                      <div>Sell: <strong>{formatInr(p.sellingPrice)}</strong> / {p.unit}</div>
                      <div className="text-slate-500">Cost: {formatInr(p.purchasePrice)} · Margin: {margin}%</div>
                    </td>
                    <td className={`td font-semibold ${low ? 'text-rose-700' : 'text-slate-900'}`}>
                      {p.availableStock} {p.unit}
                    </td>
                    <td className="td">
                      <StatusBadge status={p.availableStock <= 0 ? 'out_of_stock' : low ? 'low_stock' : 'in_stock'} />
                    </td>
                    <td className="td flex gap-1.5">
                      <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => openEditor(p)}>Edit</button>
                      <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => void adjustStock(p._id, 'manual_add')}>+ Add</button>
                      <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => void adjustStock(p._id, 'wastage')}>Wastage</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'batches' && (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Batch Code</th>
                <th className="th">Product</th>
                <th className="th">Remaining / Initial</th>
                <th className="th">Grade</th>
                <th className="th">Expires (FEFO)</th>
                <th className="th">Status</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b._id}>
                  <td className="td font-mono text-xs">{b.batchCode}</td>
                  <td className="td">{b.productId?.name ?? '—'}</td>
                  <td className="td">{b.remainingQty} / {b.initialQty} {b.productId?.unit ?? ''}</td>
                  <td className="td">{b.grade}</td>
                  <td className="td text-xs">{formatDate(b.expiresAt)}</td>
                  <td className="td"><StatusBadge status={b.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'categories' && (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr><th className="th">Name</th><th className="th">Slug</th><th className="th">Status</th></tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c._id}>
                  <td className="td font-medium">{c.name}</td>
                  <td className="td font-mono text-xs">{c.slug}</td>
                  <td className="td"><StatusBadge status={c.isActive ? 'active' : 'inactive'} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminShell>
  );
}
