'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, Plus } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate, formatInr } from '@/lib/api';

interface Rider {
  _id: string;
  name: string;
  phone?: string;
  riderMeta?: { vehicleNumber?: string; zone?: string; availability?: string; activeOrdersCount?: number };
}

interface DeliveryOrder {
  _id: string;
  orderNumber: string;
  status: string;
  pricing: { grandTotal: number };
  payment: { method: string; status: string };
  deliveryAddress: { recipientName: string; phone: string; line1: string; pincode: string };
  deliverySlot: { label: string; date: string };
  delivery: { riderId?: string; riderName?: string; failureReason?: string; deliveredAt?: string };
}

interface Slot {
  _id: string;
  label: string;
  startTime: string;
  endTime: string;
  maxOrders: number;
  isActive: boolean;
}

export default function DeliveryPage() {
  const [board, setBoard] = useState<DeliveryOrder[]>([]);
  const [history, setHistory] = useState<DeliveryOrder[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [tab, setTab] = useState<'dispatch' | 'slots' | 'history'>('dispatch');
  const [selectedRider, setSelectedRider] = useState<Record<string, string>>({});
  const [slotForm, setSlotForm] = useState({ label: '', startTime: '07:00', endTime: '10:00', maxOrders: 100 });
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const [b, r, s, h] = await Promise.all([
        apiRequest<DeliveryOrder[]>('/delivery/dispatch-board'),
        apiRequest<Rider[]>('/delivery/riders'),
        apiRequest<Slot[]>('/delivery/slots'),
        apiRequest<DeliveryOrder[]>('/delivery/history'),
      ]);
      setBoard(b || []);
      setRiders(r || []);
      setSlots(s || []);
      setHistory(h || []);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to load delivery data');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const assignRider = async (orderId: string) => {
    const riderId = selectedRider[orderId];
    if (!riderId) return;
    await apiRequest(`/delivery/orders/${orderId}/assign-rider`, {
      method: 'POST',
      body: JSON.stringify({ riderId }),
    });
    setMsg('Rider assigned to order.');
    await load();
  };

  const createSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/delivery/slots', { method: 'POST', body: JSON.stringify(slotForm) });
    setSlotForm({ label: '', startTime: '07:00', endTime: '10:00', maxOrders: 100 });
    setMsg('Delivery slot added.');
    await load();
  };

  return (
    <AdminShell
      title="Delivery Operations"
      subtitle="Assign riders, configure delivery slots & monitor completed runs"
      actions={
        <button type="button" onClick={load} className="btn-secondary">
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      }
    >
      <div className="mb-4 flex gap-2">
        {(['dispatch', 'slots', 'history'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={tab === t ? 'btn-primary capitalize' : 'btn-secondary capitalize'}>
            {t === 'dispatch' ? `Dispatch Board (${board.length})` : t === 'slots' ? `Slots (${slots.length})` : `History (${history.length})`}
          </button>
        ))}
      </div>

      {msg && <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">{msg}</div>}

      {tab === 'dispatch' && (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Order</th>
                <th className="th">Drop Address</th>
                <th className="th">Slot / Payment</th>
                <th className="th">Status</th>
                <th className="th">Assign Rider</th>
              </tr>
            </thead>
            <tbody>
              {board.length === 0 ? (
                <tr><td colSpan={5} className="td py-10 text-center text-slate-400">No orders awaiting dispatch.</td></tr>
              ) : (
                board.map((o) => (
                  <tr key={o._id}>
                    <td className="td font-mono text-xs font-semibold">{o.orderNumber}</td>
                    <td className="td text-xs">
                      <p className="font-medium text-slate-900">{o.deliveryAddress.recipientName} ({o.deliveryAddress.phone})</p>
                      <p className="text-slate-500">{o.deliveryAddress.line1}, {o.deliveryAddress.pincode}</p>
                    </td>
                    <td className="td text-xs">
                      <p>{o.deliverySlot.date} · {o.deliverySlot.label}</p>
                      <p className="font-semibold">{formatInr(o.pricing.grandTotal)} ({o.payment.method.toUpperCase()})</p>
                    </td>
                    <td className="td">
                      <StatusBadge status={o.status} />
                      {o.delivery.riderName && <p className="mt-1 text-xs text-slate-500">Rider: {o.delivery.riderName}</p>}
                    </td>
                    <td className="td">
                      <div className="flex gap-2">
                        <select
                          className="input w-44 py-1 text-xs"
                          value={selectedRider[o._id] ?? ''}
                          onChange={(e) => setSelectedRider((p) => ({ ...p, [o._id]: e.target.value }))}
                        >
                          <option value="">Select rider...</option>
                          {riders.map((r) => (
                            <option key={r._id} value={r._id}>
                              {r.name} ({r.riderMeta?.activeOrdersCount ?? 0} active)
                            </option>
                          ))}
                        </select>
                        <button type="button" onClick={() => void assignRider(o._id)} className="btn-primary py-1 text-xs">
                          Assign
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'slots' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="card overflow-x-auto lg:col-span-2">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th">Label</th>
                  <th className="th">Window</th>
                  <th className="th">Max Orders</th>
                  <th className="th">Status</th>
                </tr>
              </thead>
              <tbody>
                {slots.map((s) => (
                  <tr key={s._id}>
                    <td className="td font-medium">{s.label}</td>
                    <td className="td">{s.startTime} – {s.endTime}</td>
                    <td className="td">{s.maxOrders}</td>
                    <td className="td"><StatusBadge status={s.isActive ? 'active' : 'inactive'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form onSubmit={createSlot} className="card space-y-3 p-5">
            <h2 className="font-semibold text-slate-900">Add Delivery Slot</h2>
            <div>
              <label className="label">Slot Label</label>
              <input required className="input" value={slotForm.label} onChange={(e) => setSlotForm({ ...slotForm, label: e.target.value })} placeholder="Morning Express" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Start (HH:MM)</label>
                <input required className="input" value={slotForm.startTime} onChange={(e) => setSlotForm({ ...slotForm, startTime: e.target.value })} />
              </div>
              <div>
                <label className="label">End (HH:MM)</label>
                <input required className="input" value={slotForm.endTime} onChange={(e) => setSlotForm({ ...slotForm, endTime: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label">Max Capacity</label>
              <input type="number" min={1} required className="input" value={slotForm.maxOrders} onChange={(e) => setSlotForm({ ...slotForm, maxOrders: Number(e.target.value) })} />
            </div>
            <button type="submit" className="btn-primary w-full"><Plus className="h-4 w-4" /> Create Slot</button>
          </form>
        </div>
      )}

      {tab === 'history' && (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th">Order</th>
                <th className="th">Rider</th>
                <th className="th">Customer</th>
                <th className="th">Status</th>
                <th className="th">Updated</th>
              </tr>
            </thead>
            <tbody>
              {history.map((o) => (
                <tr key={o._id}>
                  <td className="td font-mono text-xs">{o.orderNumber}</td>
                  <td className="td">{o.delivery.riderName ?? '—'}</td>
                  <td className="td">{o.deliveryAddress.recipientName} ({o.deliveryAddress.pincode})</td>
                  <td className="td">
                    <StatusBadge status={o.status} />
                    {o.delivery.failureReason && <p className="mt-1 text-xs text-rose-600">{o.delivery.failureReason}</p>}
                  </td>
                  <td className="td text-xs">{formatDate(o.delivery.deliveredAt || o.deliverySlot.date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminShell>
  );
}
