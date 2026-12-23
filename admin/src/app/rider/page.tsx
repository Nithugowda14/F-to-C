'use client';

import { useEffect, useState } from 'react';
import {
  Phone,
  MapPin,
  CheckCircle2,
  Truck,
  XCircle,
  RefreshCw,
  Copy,
  Navigation,
  ShoppingBasket,
  Clock,
  CheckSquare,
  Square,
  Banknote,
} from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatInr } from '@/lib/api';

interface RiderOrderItem {
  name: string;
  kannadaName?: string;
  imageUrl?: string;
  quantity: number;
  unit: string;
  batchAllocations?: Array<{ batchCode: string; qty: number }>;
}

interface RiderOrder {
  _id: string;
  orderNumber: string;
  status: string;
  pricing: { grandTotal: number };
  payment: { method: string; status: string };
  deliveryAddress: {
    recipientName: string;
    phone: string;
    line1: string;
    line2?: string;
    landmark?: string;
    city?: string;
    pincode: string;
  };
  deliverySlot: { label: string; date: string; startTime?: string; endTime?: string };
  delivery?: { proofNote?: string; failureReason?: string };
  fulfillment?: { bagCount?: number };
  items: RiderOrderItem[];
}

function getInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? '')
      .join('')
      .toUpperCase() || 'C'
  );
}

export default function RiderPage() {
  const [orders, setOrders] = useState<RiderOrder[]>([]);
  const [availability, setAvailability] = useState<'online' | 'offline' | 'busy'>('online');
  const [filter, setFilter] = useState<'active' | 'done' | 'all'>('active');
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const data = await apiRequest<RiderOrder[]>('/delivery/rider/orders');
      setOrders(data || []);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Unable to fetch assigned deliveries');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const changeAvailability = async (next: 'online' | 'offline' | 'busy') => {
    setAvailability(next);
    await apiRequest('/delivery/rider/status', { method: 'POST', body: JSON.stringify({ availability: next }) });
    setMsg(`Rider status set to ${next}`);
  };

  const pickup = async (id: string) => {
    await apiRequest(`/delivery/rider/orders/${id}/pickup`, { method: 'POST' });
    setMsg('Marked Out for Delivery — customer notified.');
    await load();
  };

  const deliver = async (id: string, isCod: boolean) => {
    await apiRequest(`/delivery/rider/orders/${id}/deliver`, {
      method: 'POST',
      body: JSON.stringify({ proofNote: 'Handed over at doorstep', codCollected: isCod }),
    });
    setMsg('Marked Delivered!');
    await load();
  };

  const fail = async (id: string) => {
    const reason = window.prompt('Enter delivery failure reason (e.g., Customer unavailable):');
    if (!reason || reason.trim().length < 3) return;
    await apiRequest(`/delivery/rider/orders/${id}/fail`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    setMsg('Failure logged — ops notified.');
    await load();
  };

  const copyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setMsg(`Copied phone number: ${phone}`);
    } catch {
      setMsg(phone);
    }
  };

  const toggleItem = (key: string) => {
    setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const activeOrders = orders.filter((o) => ['assigned', 'out_for_delivery'].includes(o.status));
  const doneOrders = orders.filter((o) => ['delivered', 'failed_delivery'].includes(o.status));
  const visibleOrders = filter === 'active' ? activeOrders : filter === 'done' ? doneOrders : orders;
  const codToCollect = activeOrders
    .filter((o) => o.payment.method === 'cod' && o.payment.status !== 'paid')
    .reduce((sum, o) => sum + o.pricing.grandTotal, 0);

  return (
    <AdminShell
      title="Rider Delivery Run Sheet"
      subtitle="Call customers directly, verify ordered items &amp; complete drop-offs"
      requiredRole="rider"
      loginPath="/rider/login"
      actions={
        <div className="flex items-center gap-2">
          <select
            className="input w-32 py-1.5 text-xs"
            value={availability}
            onChange={(e) => void changeAvailability(e.target.value as 'online' | 'offline' | 'busy')}
          >
            <option value="online">Online</option>
            <option value="busy">Busy</option>
            <option value="offline">Offline</option>
          </select>
          <button type="button" onClick={load} className="btn-secondary py-1.5" aria-label="Refresh deliveries">
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        {msg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
            {msg}
          </div>
        )}

        {/* Quick Run Summary */}
        <div className="grid grid-cols-3 gap-3">
          <div className="card p-3.5 text-center">
            <p className="text-xl font-bold text-slate-900">{activeOrders.length}</p>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Active Stops</p>
          </div>
          <div className="card p-3.5 text-center">
            <p className="text-xl font-bold text-brand-700">{doneOrders.filter((o) => o.status === 'delivered').length}</p>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Delivered</p>
          </div>
          <div className="card p-3.5 text-center">
            <p className="text-xl font-bold text-amber-700">{formatInr(codToCollect)}</p>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">COD to Collect</p>
          </div>
        </div>

        {/* Status Tabs */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={filter === 'active' ? 'btn-primary rounded-full px-4 py-1.5 text-xs' : 'btn-secondary rounded-full px-4 py-1.5 text-xs'}
          >
            Active ({activeOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('done')}
            className={filter === 'done' ? 'btn-primary rounded-full px-4 py-1.5 text-xs' : 'btn-secondary rounded-full px-4 py-1.5 text-xs'}
          >
            Completed ({doneOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={filter === 'all' ? 'btn-primary rounded-full px-4 py-1.5 text-xs' : 'btn-secondary rounded-full px-4 py-1.5 text-xs'}
          >
            All ({orders.length})
          </button>
        </div>

        {/* Delivery Cards */}
        {visibleOrders.length === 0 ? (
          <div className="card p-10 text-center text-sm text-slate-400">
            No {filter === 'all' ? '' : filter} deliveries found.
          </div>
        ) : (
          visibleOrders.map((o) => {
            const addr = o.deliveryAddress;
            const fullAddress = [addr.line1, addr.line2, addr.landmark, addr.city, addr.pincode].filter(Boolean).join(', ');
            const telHref = `tel:${addr.phone.replace(/[^\d+]/g, '')}`;
            const mapsHref = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`;
            const isCodPending = o.payment.method === 'cod' && o.payment.status !== 'paid';
            const items = o.items ?? [];
            const checkedCount = items.filter((_, idx) => checkedItems[`${o._id}:${idx}`]).length;

            return (
              <article
                key={o._id}
                className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${
                  o.status === 'out_for_delivery' ? 'border-emerald-300 ring-1 ring-emerald-200' : 'border-slate-200'
                }`}
              >
                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">{o.orderNumber}</span>
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                      <Clock className="h-3.5 w-3.5" /> {o.deliverySlot.date} · {o.deliverySlot.label}
                    </span>
                  </div>
                  <StatusBadge status={o.status} />
                </div>

                <div className="space-y-3 p-4">
                  {/* Prominent Customer & One-Tap Call Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">
                        {getInitials(addr.recipientName)}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-base font-bold text-slate-900">{addr.recipientName}</p>
                        <p className="text-xs tabular-nums text-slate-600">{addr.phone}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <a
                        href={telHref}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700"
                      >
                        <Phone className="h-3.5 w-3.5" /> Call
                      </a>
                      <a
                        href={`https://wa.me/${addr.phone.replace(/\D/g, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700"
                      >
                        WhatsApp
                      </a>
                      <button
                        type="button"
                        onClick={() => void copyPhone(addr.phone)}
                        className="btn-secondary rounded-xl px-2.5 py-2"
                        aria-label={`Copy ${addr.recipientName}'s phone number`}
                        title="Copy phone number"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Address + Directions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                    <p className="flex min-w-[180px] flex-1 items-start gap-2">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
                      <span>{fullAddress}</span>
                    </p>
                    <a
                      href={mapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <Navigation className="h-3.5 w-3.5" /> Directions
                    </a>
                  </div>

                  {/* Ordered Items Checklist */}
                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                      <span className="inline-flex items-center gap-1.5">
                        <ShoppingBasket className="h-3.5 w-3.5 text-brand-700" />
                        Ordered Items ({items.length})
                        {o.fulfillment?.bagCount ? ` · ${o.fulfillment.bagCount} bag(s)` : ''}
                      </span>
                      <span className={checkedCount === items.length && items.length > 0 ? 'text-emerald-700' : 'text-slate-500'}>
                        {checkedCount}/{items.length} checked
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {items.length === 0 ? (
                        <li className="px-3 py-2.5 text-xs text-slate-400">No items attached to this order.</li>
                      ) : (
                        items.map((item, idx) => {
                          const key = `${o._id}:${idx}`;
                          const isChecked = Boolean(checkedItems[key]);
                          return (
                            <li key={key}>
                              <button
                                type="button"
                                onClick={() => toggleItem(key)}
                                className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition hover:bg-slate-50 ${
                                  isChecked ? 'bg-emerald-50/70 text-slate-500 line-through' : 'text-slate-800'
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2.5">
                                  {isChecked ? (
                                    <CheckSquare className="h-4 w-4 shrink-0 text-brand-600" />
                                  ) : (
                                    <Square className="h-4 w-4 shrink-0 text-slate-400" />
                                  )}
                                  {item.imageUrl ? (
                                    <img src={item.imageUrl} alt={item.name} className="h-9 w-9 shrink-0 rounded-lg object-cover bg-slate-100" />
                                  ) : null}
                                  <span className="min-w-0">
                                    <span className="block truncate font-medium">{item.name}</span>
                                    {item.kannadaName && (
                                      <span className="block text-[11px] font-normal text-slate-500 no-underline">
                                        {item.kannadaName}
                                      </span>
                                    )}
                                    {item.batchAllocations && item.batchAllocations.length > 0 && (
                                      <span className="block text-[11px] font-normal text-slate-400 no-underline">
                                        Lot: {item.batchAllocations.map((b) => `${b.batchCode} (${b.qty})`).join(', ')}
                                      </span>
                                    )}
                                  </span>
                                </span>
                                <span className="shrink-0 rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-bold text-brand-700 no-underline">
                                  {item.quantity} {item.unit}
                                </span>
                              </button>
                            </li>
                          );
                        })
                      )}
                    </ul>
                  </div>

                  {/* Payment Banner */}
                  <div
                    className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-sm font-bold ${
                      isCodPending
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {isCodPending ? <Banknote className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                      {isCodPending ? 'Collect Cash on Delivery' : 'Prepaid Order'}
                    </span>
                    <span className="text-base">{formatInr(o.pricing.grandTotal)}</span>
                  </div>

                  {/* Action Buttons */}
                  {o.status === 'assigned' && (
                    <button type="button" onClick={() => void pickup(o._id)} className="btn-primary w-full rounded-xl py-2.5">
                      <Truck className="h-4 w-4" /> Start Delivery
                    </button>
                  )}
                  {o.status === 'out_for_delivery' && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void deliver(o._id, o.payment.method === 'cod')}
                        className="btn-primary flex-1 rounded-xl py-2.5"
                      >
                        <CheckCircle2 className="h-4 w-4" /> Mark Delivered
                      </button>
                      <button type="button" onClick={() => void fail(o._id)} className="btn-danger rounded-xl px-4 py-2.5">
                        <XCircle className="h-4 w-4" /> Failed
                      </button>
                    </div>
                  )}
                  {o.status === 'delivered' && (
                    <p className="text-xs font-semibold text-emerald-700">
                      ✓ {o.delivery?.proofNote || 'Delivered to customer'}
                    </p>
                  )}
                  {o.status === 'failed_delivery' && (
                    <p className="text-xs font-semibold text-rose-700">
                      ✗ Reason: {o.delivery?.failureReason || 'Delivery failed'}
                    </p>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </AdminShell>
  );
}
