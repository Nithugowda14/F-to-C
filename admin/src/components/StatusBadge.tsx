'use client';

export function StatusBadge({ status }: { status: string }) {
  const normalized = (status || '').toLowerCase();
  let cls = 'bg-slate-100 text-slate-700';

  if (['delivered', 'paid', 'active', 'received', 'resolved', 'in_stock', 'online'].includes(normalized)) {
    cls = 'bg-emerald-100 text-emerald-800';
  } else if (['confirmed', 'picking', 'packed', 'ready_for_delivery', 'assigned', 'out_for_delivery', 'in_transit', 'in_progress', 'partial'].includes(normalized)) {
    cls = 'bg-blue-100 text-blue-800';
  } else if (['pending', 'pending_payment', 'ordered', 'open', 'low_stock', 'pending_verification', 'busy', 'partially_received', 'refund_pending'].includes(normalized)) {
    cls = 'bg-amber-100 text-amber-800';
  } else if (['cancelled', 'failed', 'failed_delivery', 'refunded', 'expired', 'suspended', 'rejected', 'out_of_stock', 'inactive'].includes(normalized)) {
    cls = 'bg-rose-100 text-rose-800';
  }

  return <span className={`badge ${cls}`}>{status.replace(/_/g, ' ')}</span>;
}
