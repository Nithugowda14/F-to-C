'use client';

import { useEffect, useState } from 'react';
import { Search, RefreshCw } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate, formatInr } from '@/lib/api';

interface OrderRow {
  _id: string;
  orderNumber: string;
  status: string;
  createdAt: string;
  pricing: { grandTotal: number; subtotal: number; discount: number; deliveryFee: number };
  payment: { method: string; status: string };
  deliveryAddress: { recipientName: string; phone: string; pincode: string; city: string };
  deliverySlot: { label: string; date: string; startTime: string; endTime: string };
  items: Array<{ name: string; quantity: number; unit: string; unitPrice: number }>;
}

const STATUS_OPTIONS = [
  '',
  'pending_payment',
  'confirmed',
  'picking',
  'packed',
  'ready_for_delivery',
  'assigned',
  'out_for_delivery',
  'delivered',
  'failed_delivery',
  'cancelled',
  'refunded',
];

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [refundOrder, setRefundOrder] = useState<OrderRow | null>(null);
  const [refundReason, setRefundReason] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (status) params.set('status', status);
      const data = await apiRequest<OrderRow[]>(`/admin/orders?${params.toString()}`);
      setOrders(data || []);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [status]);

  const updateStatus = async (orderId: string, nextStatus: string) => {
    try {
      await apiRequest(`/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setMessage(`Order updated to ${nextStatus}`);
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundOrder) return;
    try {
      await apiRequest(`/admin/orders/${refundOrder._id}/cancel-refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: refundReason, issueRefund: true, restockItems: true }),
      });
      setMessage(`Order ${refundOrder.orderNumber} cancelled/refunded`);
      setRefundOrder(null);
      setRefundReason('');
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Refund failed');
    }
  };

  return (
    <AdminShell
      title="Order Management"
      subtitle="Search, monitor payments, update statuses & issue refunds"
      actions={
        <button type="button" onClick={load} className="btn-secondary">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      }
    >
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="input pl-9"
            placeholder="Search order #, recipient, phone, pincode..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void load()}
          />
        </div>
        <select className="input w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUS_OPTIONS.map((s) => (
            <option key={s || 'all'} value={s}>
              {s ? s.replace(/_/g, ' ') : 'All statuses'}
            </option>
          ))}
        </select>
        <button type="button" onClick={load} className="btn-primary">
          Filter
        </button>
      </div>

      {message && (
        <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">
          {message}
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Order</th>
              <th className="th">Customer</th>
              <th className="th">Items</th>
              <th className="th">Slot</th>
              <th className="th">Total / Payment</th>
              <th className="th">Status</th>
              <th className="th">Actions</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={7} className="td py-10 text-center text-slate-400">
                  {loading ? 'Loading orders...' : 'No orders found.'}
                </td>
              </tr>
            ) : (
              orders.map((o) => (
                <tr key={o._id}>
                  <td className="td">
                    <p className="font-mono text-xs font-semibold text-slate-900">{o.orderNumber}</p>
                    <p className="text-xs text-slate-500">{formatDate(o.createdAt)}</p>
                  </td>
                  <td className="td">
                    <p className="font-medium text-slate-900">{o.deliveryAddress?.recipientName}</p>
                    <p className="text-xs text-slate-500">{o.deliveryAddress?.phone} · {o.deliveryAddress?.pincode}</p>
                  </td>
                  <td className="td text-xs">
                    {o.items?.slice(0, 3).map((it, idx) => (
                      <div key={idx}>{it.name} × {it.quantity} {it.unit}</div>
                    ))}
                    {o.items?.length > 3 && <div className="text-slate-400">+{o.items.length - 3} more</div>}
                  </td>
                  <td className="td text-xs">
                    <div className="font-medium">{o.deliverySlot?.date}</div>
                    <div className="text-slate-500">{o.deliverySlot?.label}</div>
                  </td>
                  <td className="td">
                    <p className="font-semibold text-slate-900">{formatInr(o.pricing?.grandTotal)}</p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span className="text-[11px] uppercase text-slate-500">{o.payment?.method}</span>
                      <StatusBadge status={o.payment?.status || 'pending'} />
                    </div>
                  </td>
                  <td className="td">
                    <StatusBadge status={o.status} />
                  </td>
                  <td className="td space-y-1.5">
                    <select
                      className="input py-1 text-xs"
                      value={o.status}
                      onChange={(e) => void updateStatus(o._id, e.target.value)}
                    >
                      {STATUS_OPTIONS.filter(Boolean).map((s) => (
                        <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                      ))}
                    </select>
                    {!['cancelled', 'refunded'].includes(o.status) && (
                      <button
                        type="button"
                        onClick={() => setRefundOrder(o)}
                        className="btn-danger w-full py-1 text-xs"
                      >
                        Cancel / Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {refundOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleRefundSubmit} className="card w-full max-w-md space-y-4 p-6">
            <h2 className="text-lg font-semibold text-slate-900">Cancel &amp; Refund {refundOrder.orderNumber}</h2>
            <p className="text-sm text-slate-600">
              Total: <strong>{formatInr(refundOrder.pricing.grandTotal)}</strong> ({refundOrder.payment.method.toUpperCase()}). Stock will be restocked automatically.
            </p>
            <div>
              <label className="label">Reason</label>
              <textarea
                required
                minLength={3}
                className="input"
                rows={3}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Customer requested cancellation / damaged item"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setRefundOrder(null)}>
                Close
              </button>
              <button type="submit" className="btn-danger">
                Confirm Cancel &amp; Refund
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminShell>
  );
}
