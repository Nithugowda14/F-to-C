'use client';

import { useEffect, useState } from 'react';
import { MapPin, Plus, RefreshCw, X } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate, formatInr } from '@/lib/api';

interface Farmer {
  _id: string;
  farmerCode: string;
  name: string;
  phone: string;
  farmName: string;
  location: { village: string; district: string; state: string; pincode: string; coordinates?: { lat: number; lng: number } };
  cropsAvailable: string[];
  paymentDetails?: { bankName?: string; accountNumberMasked?: string; upiIdMasked?: string };
  status: string;
  totalProcurements: number;
  totalPaidAmount: number;
}

interface ProcurementHistory {
  _id: string;
  purchaseOrderNumber: string;
  procurementDate: string;
  expectedArrivalDate?: string;
  status: string;
  paymentStatus: string;
  totalEstimatedCost: number;
}

interface FarmerTrackingData {
  farmer: Farmer;
  procurementHistory: ProcurementHistory[];
}

export default function FarmersPage() {
  const [farmers, setFarmers] = useState<Farmer[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState({
    name: '',
    phone: '+91',
    farmName: '',
    village: '',
    district: '',
    state: 'Rajasthan',
    pincode: '',
    crops: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    upiId: '',
    lat: '',
    lng: '',
  });
  const [tracking, setTracking] = useState<FarmerTrackingData | null>(null);

  const load = async () => {
    const data = await apiRequest<Farmer[]>('/farmers');
    setFarmers(data || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/farmers', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          phone: form.phone,
          farmName: form.farmName,
          location: {
            village: form.village,
            district: form.district,
            state: form.state,
            pincode: form.pincode,
            ...(form.lat && form.lng ? { coordinates: { lat: Number(form.lat), lng: Number(form.lng) } } : {}),
          },
          cropsAvailable: form.crops.split(',').map((c) => c.trim()).filter(Boolean),
          paymentDetails: {
            bankName: form.bankName || undefined,
            accountNumber: form.accountNumber || undefined,
            ifscCode: form.ifscCode || undefined,
            upiId: form.upiId || undefined,
          },
          status: 'active',
        }),
      });
      setMsg('Farmer registered (payment details AES-256-GCM encrypted & masked).');
      setShowForm(false);
      setForm({ name: '', phone: '+91', farmName: '', village: '', district: '', state: 'Rajasthan', pincode: '', crops: '', bankName: '', accountNumber: '', ifscCode: '', upiId: '', lat: '', lng: '' });
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to register farmer');
    }
  };

  const loadTracking = async (farmerId: string) => {
    try {
      const data = await apiRequest<FarmerTrackingData>(`/farmers/${farmerId}`);
      setTracking(data);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to load farmer tracking');
    }
  };

  return (
    <AdminShell
      title="Farmer Management"
      subtitle="Registered partner farms, crops & encrypted payout details"
      actions={
        <>
          <button type="button" onClick={load} className="btn-secondary"><RefreshCw className="h-4 w-4" /></button>
          <button type="button" onClick={() => setShowForm((v) => !v)} className="btn-primary">
            <Plus className="h-4 w-4" /> Register Farmer
          </button>
        </>
      }
    >
      {msg && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{msg}</div>}

      {showForm && (
        <form onSubmit={handleSubmit} className="card mb-6 grid grid-cols-1 gap-3 p-5 md:grid-cols-3">
          <div><label className="label">Farmer Name</label><input required className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label className="label">Mobile (+91...)</label><input required className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          <div><label className="label">Farm Name</label><input required className="input" value={form.farmName} onChange={(e) => setForm({ ...form, farmName: e.target.value })} /></div>
          <div><label className="label">Village</label><input required className="input" value={form.village} onChange={(e) => setForm({ ...form, village: e.target.value })} /></div>
          <div><label className="label">District</label><input required className="input" value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} /></div>
          <div><label className="label">Pincode</label><input required pattern="\d{6}" className="input" value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></div>
          <div><label className="label">Farm Latitude (optional)</label><input type="number" min={-90} max={90} step="any" className="input" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} /></div>
          <div><label className="label">Farm Longitude (optional)</label><input type="number" min={-180} max={180} step="any" className="input" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} /></div>
          <div className="md:col-span-3"><label className="label">Crops Available (comma-separated)</label><input className="input" placeholder="Tomato, Onion, Spinach" value={form.crops} onChange={(e) => setForm({ ...form, crops: e.target.value })} /></div>
          <div><label className="label">Bank Name (optional)</label><input className="input" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></div>
          <div><label className="label">Account # (encrypted)</label><input className="input" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></div>
          <div><label className="label">UPI ID (encrypted)</label><input className="input" value={form.upiId} onChange={(e) => setForm({ ...form, upiId: e.target.value })} /></div>
          <div className="flex justify-end gap-2 md:col-span-3">
            <button type="button" className="btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
            <button type="submit" className="btn-primary">Save Farmer</button>
          </div>
        </form>
      )}

      {tracking && (
        <div className="card mb-6 p-5">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Farmer Tracking — {tracking.farmer.farmName}</h2>
              <p className="text-sm text-slate-500">{tracking.farmer.name} · {tracking.farmer.location.village}, {tracking.farmer.location.district}</p>
            </div>
            <button type="button" onClick={() => setTracking(null)} className="btn-secondary py-1" aria-label="Close farmer tracking"><X className="h-4 w-4" /></button>
          </div>
          {tracking.farmer.location.coordinates ? (
            <a
              className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-brand-700 hover:underline"
              href={`https://www.google.com/maps?q=${tracking.farmer.location.coordinates.lat},${tracking.farmer.location.coordinates.lng}`}
              target="_blank"
              rel="noreferrer"
            >
              <MapPin className="h-4 w-4" /> Open farm location on map
            </a>
          ) : (
            <p className="mb-4 text-sm text-amber-700">No GPS coordinates recorded for this farm.</p>
          )}
          <div className="space-y-3">
            {tracking.procurementHistory.length === 0 ? (
              <p className="text-sm text-slate-500">No procurement journey recorded yet.</p>
            ) : tracking.procurementHistory.map((po) => (
              <div key={po._id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-xs font-semibold">{po.purchaseOrderNumber}</p>
                  <StatusBadge status={po.status} />
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Procurement: {formatDate(po.procurementDate)}
                  {po.expectedArrivalDate ? ` · Expected arrival: ${formatDate(po.expectedArrivalDate)}` : ''}
                </p>
                <p className="text-xs text-slate-600">Payment: {po.paymentStatus.replace(/_/g, ' ')} · {formatInr(po.totalEstimatedCost)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Code</th>
              <th className="th">Farmer &amp; Farm</th>
              <th className="th">Location</th>
              <th className="th">Crops</th>
              <th className="th">Payout (Masked)</th>
              <th className="th">Procurements</th>
              <th className="th">Status</th>
              <th className="th">Tracking</th>
            </tr>
          </thead>
          <tbody>
            {farmers.map((f) => (
              <tr key={f._id}>
                <td className="td font-mono text-xs">{f.farmerCode}</td>
                <td className="td">
                  <p className="font-medium text-slate-900">{f.name}</p>
                  <p className="text-xs text-slate-500">{f.farmName} · {f.phone}</p>
                </td>
                <td className="td text-xs">{f.location.village}, {f.location.district}, {f.location.state} ({f.location.pincode})</td>
                <td className="td text-xs">{f.cropsAvailable.join(', ') || '—'}</td>
                <td className="td text-xs">
                  {f.paymentDetails?.accountNumberMasked && <div>Acct: {f.paymentDetails.accountNumberMasked}</div>}
                  {f.paymentDetails?.upiIdMasked && <div>UPI: {f.paymentDetails.upiIdMasked}</div>}
                </td>
                <td className="td text-xs">
                  <div>{f.totalProcurements} POs</div>
                  <div className="font-semibold">{formatInr(f.totalPaidAmount)} paid</div>
                </td>
                <td className="td"><StatusBadge status={f.status} /></td>
                <td className="td">
                  <button type="button" className="btn-secondary py-1 text-xs" onClick={() => void loadTracking(f._id)}>
                    <MapPin className="h-4 w-4" /> Track
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
