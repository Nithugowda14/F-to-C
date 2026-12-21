'use client';

import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate } from '@/lib/api';

interface Coupon {
  _id: string;
  code: string;
  description: string;
  discountType: string;
  discountValue: number;
  minOrderAmount: number;
  usedCount: number;
  usageLimit: number;
  endsAt: string;
  isActive: boolean;
}
interface Banner {
  _id: string;
  title: string;
  subtitle?: string;
  imageUrl: string;
  targetType: string;
  isActive: boolean;
}

export default function PromotionsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [cForm, setCForm] = useState({ code: '', description: '', discountType: 'percent', discountValue: 10, minOrderAmount: 199 });
  const [bForm, setBForm] = useState({ title: '', subtitle: '', imageUrl: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=1200' });

  const load = async () => {
    const [c, b] = await Promise.all([
      apiRequest<Coupon[]>('/admin/coupons'),
      apiRequest<Banner[]>('/admin/banners'),
    ]);
    setCoupons(c || []);
    setBanners(b || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const createCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/admin/coupons', {
      method: 'POST',
      body: JSON.stringify({
        ...cForm,
        discountValue: Number(cForm.discountValue),
        minOrderAmount: Number(cForm.minOrderAmount),
        startsAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 90 * 86400000).toISOString(),
      }),
    });
    setCForm({ code: '', description: '', discountType: 'percent', discountValue: 10, minOrderAmount: 199 });
    await load();
  };

  const createBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/admin/banners', { method: 'POST', body: JSON.stringify(bForm) });
    setBForm({ title: '', subtitle: '', imageUrl: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=1200' });
    await load();
  };

  return (
    <AdminShell title="Promotions, Coupons &amp; Banners" subtitle="Manage mobile homepage banners and discount codes">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <form onSubmit={createCoupon} className="card space-y-3 p-5">
            <h2 className="font-semibold">Create Coupon</h2>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Code</label><input required className="input uppercase" value={cForm.code} onChange={(e) => setCForm({ ...cForm, code: e.target.value })} placeholder="FRESH15" /></div>
              <div>
                <label className="label">Type</label>
                <select className="input" value={cForm.discountType} onChange={(e) => setCForm({ ...cForm, discountType: e.target.value })}>
                  <option value="percent">Percent %</option>
                  <option value="flat">Flat ₹</option>
                </select>
              </div>
              <div><label className="label">Value</label><input type="number" required className="input" value={cForm.discountValue} onChange={(e) => setCForm({ ...cForm, discountValue: Number(e.target.value) })} /></div>
              <div><label className="label">Min Order ₹</label><input type="number" required className="input" value={cForm.minOrderAmount} onChange={(e) => setCForm({ ...cForm, minOrderAmount: Number(e.target.value) })} /></div>
            </div>
            <div><label className="label">Description</label><input required className="input" value={cForm.description} onChange={(e) => setCForm({ ...cForm, description: e.target.value })} /></div>
            <button type="submit" className="btn-primary w-full"><Plus className="h-4 w-4" /> Add Coupon</button>
          </form>

          <div className="card overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className="th">Code</th><th className="th">Discount</th><th className="th">Usage</th><th className="th">Valid Until</th></tr></thead>
              <tbody>
                {coupons.map((c) => (
                  <tr key={c._id}>
                    <td className="td font-mono font-semibold">{c.code}</td>
                    <td className="td text-xs">{c.discountType === 'percent' ? `${c.discountValue}%` : `₹${c.discountValue}`} (min ₹{c.minOrderAmount})</td>
                    <td className="td text-xs">{c.usedCount} / {c.usageLimit}</td>
                    <td className="td text-xs">{formatDate(c.endsAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-4">
          <form onSubmit={createBanner} className="card space-y-3 p-5">
            <h2 className="font-semibold">Create Homepage Banner</h2>
            <div><label className="label">Title</label><input required className="input" value={bForm.title} onChange={(e) => setBForm({ ...bForm, title: e.target.value })} /></div>
            <div><label className="label">Subtitle</label><input className="input" value={bForm.subtitle} onChange={(e) => setBForm({ ...bForm, subtitle: e.target.value })} /></div>
            <div><label className="label">Image URL</label><input required className="input" value={bForm.imageUrl} onChange={(e) => setBForm({ ...bForm, imageUrl: e.target.value })} /></div>
            <button type="submit" className="btn-primary w-full"><Plus className="h-4 w-4" /> Publish Banner</button>
          </form>

          <div className="space-y-3">
            {banners.map((b) => (
              <div key={b._id} className="card flex items-center justify-between p-4">
                <div>
                  <p className="font-semibold text-slate-900">{b.title}</p>
                  <p className="text-xs text-slate-500">{b.subtitle}</p>
                </div>
                <StatusBadge status={b.isActive ? 'active' : 'inactive'} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </AdminShell>
  );
}
