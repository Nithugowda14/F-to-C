'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCcw, RotateCcw, ShieldAlert } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { apiRequest } from '@/lib/api';

interface PayPalTransaction {
  _id: string;
  orderNumber: string;
  customerId?: { name?: string; email?: string; phone?: string } | string;
  providerOrderId?: string;
  providerTransactionId?: string;
  amount: number;
  currency: string;
  status: string;
  mode: string;
  payerEmail?: string;
  refundId?: string;
  refundAmount?: number;
  refundReason?: string;
  failureReason?: string;
  webhookEvents?: Array<{ eventType: string; receivedAt: string; verified: boolean }>;
  createdAt: string;
}

interface PayPalConfig {
  configured: boolean;
  mode: string;
  domesticInrAllowed: boolean;
  supportedCurrencies: string[];
  indiaComplianceNote: string;
}

export default function PayPalPaymentsPage() {
  const [txs, setTxs] = useState<PayPalTransaction[]>([]);
  const [config, setConfig] = useState<PayPalConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [cfg, list] = await Promise.all([
        apiRequest<PayPalConfig>('/payments/paypal/config'),
        apiRequest<PayPalTransaction[]>('/payments/paypal/transactions'),
      ]);
      setConfig(cfg);
      setTxs(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load PayPal transactions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRefund = async (tx: PayPalTransaction) => {
    const reason = window.prompt(`Refund reason for ${tx.orderNumber} (${tx.currency} ${tx.amount.toFixed(2)}):`, 'Customer refund requested');
    if (!reason || reason.trim().length < 3) return;
    setBusyId(tx._id);
    setError('');
    try {
      await apiRequest(`/payments/paypal/transactions/${tx._id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refund failed');
    } finally {
      setBusyId('');
    }
  };

  return (
    <AdminShell
      title="PayPal Payments"
      subtitle="Cross-border PayPal Checkout transactions, webhook verification & refunds"
      actions={
        <button type="button" onClick={() => void loadData()} className="btn-secondary">
          <RefreshCcw className="h-4 w-4" /> Refresh
        </button>
      }
    >
      {config && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              Mode: {config.mode.toUpperCase()} · Live Credentials: {config.configured ? 'Configured' : 'Not Set (Sandbox Sim)'} · Domestic INR:{' '}
              {config.domesticInrAllowed ? 'Enabled' : 'Disabled'}
            </p>
            <p className="mt-1 text-xs text-amber-800">{config.indiaComplianceNote}</p>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Transaction / PayPal ID</th>
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Amount</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Refund / Webhooks</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  Loading PayPal transactions...
                </td>
              </tr>
            ) : txs.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  No PayPal transactions recorded yet.
                </td>
              </tr>
            ) : (
              txs.map((tx) => {
                const cust = typeof tx.customerId === 'object' && tx.customerId ? tx.customerId : null;
                return (
                  <tr key={tx._id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs">
                      <div className="font-semibold text-slate-900">{tx.providerTransactionId || tx.providerOrderId || tx._id}</div>
                      <div className="text-slate-500">{tx.mode}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{tx.orderNumber}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{cust?.name || 'Customer'}</div>
                      <div className="text-xs text-slate-500">{tx.payerEmail || cust?.email || '—'}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {tx.currency} {Number(tx.amount || 0).toFixed(2)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                          tx.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800'
                            : tx.status === 'refunded'
                              ? 'bg-blue-100 text-blue-800'
                              : tx.status === 'failed' || tx.status === 'cancelled'
                                ? 'bg-red-100 text-red-800'
                                : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {tx.status}
                      </span>
                      {tx.failureReason && <div className="mt-1 text-[11px] text-red-600">{tx.failureReason}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{new Date(tx.createdAt).toLocaleString()}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{tx.refundId ? `Refund: ${tx.refundId} (${tx.currency} ${Number(tx.refundAmount || 0).toFixed(2)})` : 'No refund'}</div>
                      <div className="text-slate-400">Webhooks: {tx.webhookEvents?.length || 0}</div>
                    </td>
                    <td className="px-4 py-3">
                      {tx.status === 'completed' ? (
                        <button
                          type="button"
                          disabled={busyId === tx._id}
                          onClick={() => void handleRefund(tx)}
                          className="btn-secondary text-xs text-red-600"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> {busyId === tx._id ? 'Refunding...' : 'Issue Refund'}
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
