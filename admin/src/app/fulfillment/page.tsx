'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, CheckCircle2, PackageCheck } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';

interface FulfillmentOrder {
  _id: string;
  orderNumber: string;
  status: string;
  deliverySlot: { label: string; date: string; startTime: string; endTime: string };
  items: Array<{ name: string; sku: string; quantity: number; unit: string; batchAllocations?: Array<{ batchCode: string; qty: number }> }>;
  deliveryAddress: { recipientName: string; pincode: string };
}

export default function FulfillmentPage() {
  const [queue, setQueue] = useState<FulfillmentOrder[]>([]);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<FulfillmentOrder[]>('/inventory/fulfillment/queue');
      setQueue(data || []);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to load fulfillment queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const startPicking = async (orderId: string) => {
    await apiRequest(`/inventory/fulfillment/${orderId}/start-picking`, { method: 'POST' });
    setNotice('Picking started — customer notified.');
    await load();
  };

  const packVerify = async (orderId: string) => {
    await apiRequest(`/inventory/fulfillment/${orderId}/pack-verify`, {
      method: 'POST',
      body: JSON.stringify({ bagCount: 1, notes: 'Weight & freshness verified' }),
    });
    setNotice('Order packed, verified & moved to Ready for Delivery.');
    await load();
  };

  return (
    <AdminShell
      title="Warehouse Fulfillment Queue"
      subtitle="Pick, verify FEFO batches & pack orders for dispatch"
      actions={
        <button type="button" onClick={load} className="btn-secondary">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      }
    >
      {notice && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{notice}</div>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {queue.length === 0 ? (
          <div className="card col-span-full p-12 text-center text-sm text-slate-400">
            {loading ? 'Loading queue...' : 'No pending orders in warehouse queue.'}
          </div>
        ) : (
          queue.map((order) => (
            <div key={order._id} className="card flex flex-col justify-between p-5">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-sm font-bold text-slate-900">{order.orderNumber}</p>
                    <p className="text-xs text-slate-500">
                      {order.deliverySlot.date} · {order.deliverySlot.label}
                    </p>
                  </div>
                  <StatusBadge status={order.status} />
                </div>

                <ul className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-sm">
                  {order.items.map((it, idx) => (
                    <li key={idx} className="flex justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-800">{it.name}</p>
                        {it.batchAllocations && it.batchAllocations.length > 0 && (
                          <p className="text-[11px] text-slate-400">
                            Lot: {it.batchAllocations.map((b) => `${b.batchCode} (${b.qty})`).join(', ')}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 font-semibold text-brand-700">
                        {it.quantity} {it.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 flex gap-2 border-t border-slate-100 pt-3">
                {order.status === 'confirmed' && (
                  <button type="button" onClick={() => void startPicking(order._id)} className="btn-primary flex-1">
                    <PackageCheck className="h-4 w-4" /> Start Picking
                  </button>
                )}
                {['confirmed', 'picking'].includes(order.status) && (
                  <button type="button" onClick={() => void packVerify(order._id)} className="btn-secondary flex-1">
                    <CheckCircle2 className="h-4 w-4" /> Pack &amp; Verify
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </AdminShell>
  );
}
