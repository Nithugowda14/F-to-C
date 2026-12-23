'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  RefreshCw,
  TrendingUp,
  TrendingDown,
  ShoppingBag,
  Users,
  Tractor,
  Sparkles,
  AlertTriangle,
  Activity,
  DollarSign,
} from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { apiRequest, formatInr } from '@/lib/api';

interface DecisionRec {
  id: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  category: string;
  headline: string;
  issue: string;
  action: string;
  expectedImpact: string;
  reason: string;
  metrics: Record<string, string | number>;
}

interface BiData {
  range: { key: string; from: string; to: string };
  financials: {
    totalOrders: number;
    activeOrders: number;
    grossSales: number;
    discounts: number;
    refunds: number;
    netRevenue: number;
    cogs: number;
    grossProfit: number;
    profitMargin: number;
    aov: number;
    procurementCost: number;
    wastageCost: number;
  };
  comparisons: {
    revenuePct: number;
    ordersPct: number;
    aovPct: number;
    profitPct: number;
  };
  customers: {
    totalCustomers: number;
    newCustomers: number;
    returningCustomers: number;
    retentionRate: number;
    avgSpendPerBuyer: number;
  };
  sales: {
    dailyTrend: Array<{ date: string; revenue: number; orders: number }>;
    categorySales: Array<{ category: string; revenue: number }>;
    topProducts: Array<{ id: string; name: string; revenue: number; qty: number; profit: number }>;
  };
  inventory: {
    totalSkus: number;
    inventoryValue: number;
    lowStockCount: number;
    outOfStockCount: number;
    expiringBatchCount: number;
    wastageCost: number;
  };
  procurement: { activeFarmers: number; totalOrders: number; spend: number; paid: number; pendingPayables: number };
  delivery: { totalDeliveries: number; successful: number; failed: number; codCollected: number };
  decisionEngine: {
    primary: DecisionRec;
    recommendations: DecisionRec[];
    generatedAt: string;
  };
}

const RANGES = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', 'Last 7 Days'],
  ['30d', 'Last 30 Days'],
  ['90d', 'Last 90 Days'],
  ['this_month', 'This Month'],
  ['last_month', 'Last Month'],
  ['this_year', 'This Year'],
] as const;

function Delta({ pct }: { pct: number }) {
  const up = pct >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-emerald-700' : 'text-rose-600'}`}>
      {up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
      {up ? '+' : ''}
      {pct}%
    </span>
  );
}

const PRIORITY_STYLE: Record<string, string> = {
  critical: 'border-rose-300 bg-rose-50 text-rose-800',
  high: 'border-amber-300 bg-amber-50 text-amber-900',
  medium: 'border-blue-300 bg-blue-50 text-blue-900',
  low: 'border-emerald-300 bg-emerald-50 text-emerald-900',
};

export default function DashboardPage() {
  const [range, setRange] = useState<string>('30d');
  const [bi, setBi] = useState<BiData | null>(null);
  const [lastUpdated, setLastUpdated] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (selectedRange = range) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<BiData>(`/admin/bi?range=${selectedRange}`);
      setBi(res);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load business intelligence');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load(range);
    const id = setInterval(() => void load(range), 30000);
    return () => clearInterval(id);
  }, [range, load]);

  const maxRev = Math.max(1, ...(bi?.sales.dailyTrend.map((d) => d.revenue) ?? [1]));
  const maxCat = Math.max(1, ...(bi?.sales.categorySales.map((c) => c.revenue) ?? [1]));

  return (
    <AdminShell
      title="Business Intelligence &amp; Operations"
      subtitle={lastUpdated ? `Live polling every 30s · Last updated ${lastUpdated}` : 'Real-time analytics & decision engine'}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-36 py-1.5 text-xs" value={range} onChange={(e) => setRange(e.target.value)}>
            {RANGES.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => void load(range)} className="btn-secondary py-1.5">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      }
    >
      {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

      {!bi ? (
        <div className="card p-12 text-center text-sm text-slate-500">Loading real-time analytics...</div>
      ) : (
        <div className="space-y-6">
          {/* YOUR NEXT BUSINESS DECISION */}
          <section className="glass-hero p-6">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-400">
                <Sparkles className="h-4 w-4" /> Your Next Business Decision
              </span>
              <span className="rounded-full bg-white/10 px-3 py-0.5 text-[11px] font-semibold uppercase">
                Priority: {bi.decisionEngine.primary.priority}
              </span>
            </div>
            <p className="text-lg font-semibold leading-snug sm:text-xl">{bi.decisionEngine.primary.headline}</p>
            <p className="mt-2 text-sm text-slate-300">
              <strong>Action:</strong> {bi.decisionEngine.primary.action}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              <strong>Impact:</strong> {bi.decisionEngine.primary.expectedImpact} · Grounded in live database metrics.
            </p>
          </section>

          {/* Financial KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="card p-5 transition duration-300 hover:-translate-y-1 hover:shadow-xl">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-semibold uppercase">Net Revenue</span>
                <DollarSign className="h-4 w-4 text-brand-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">{formatInr(bi.financials.netRevenue)}</p>
              <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                <span>Gross: {formatInr(bi.financials.grossSales)}</span>
                <Delta pct={bi.comparisons.revenuePct} />
              </div>
            </div>

            <div className="card p-5 transition duration-300 hover:-translate-y-1 hover:shadow-xl">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-semibold uppercase">Gross Profit / Margin</span>
                <Activity className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">{formatInr(bi.financials.grossProfit)}</p>
              <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                <span>Margin: {bi.financials.profitMargin}%</span>
                <Delta pct={bi.comparisons.profitPct} />
              </div>
            </div>

            <div className="card p-5 transition duration-300 hover:-translate-y-1 hover:shadow-xl">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-semibold uppercase">Active Orders / AOV</span>
                <ShoppingBag className="h-4 w-4 text-blue-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">{bi.financials.activeOrders}</p>
              <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                <span>AOV: {formatInr(bi.financials.aov)}</span>
                <Delta pct={bi.comparisons.ordersPct} />
              </div>
            </div>

            <div className="card p-5 transition duration-300 hover:-translate-y-1 hover:shadow-xl">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-semibold uppercase">Customers &amp; Retention</span>
                <Users className="h-4 w-4 text-indigo-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">{bi.customers.totalCustomers}</p>
              <p className="mt-1 text-xs text-slate-500">
                New: {bi.customers.newCustomers} · Retention: {bi.customers.retentionRate}%
              </p>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="card p-5 lg:col-span-2">
              <h2 className="text-sm font-semibold text-slate-900">Sales Trend</h2>
              {bi.sales.dailyTrend.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-400">No active orders in this date window.</p>
              ) : (
                <div className="mt-4 flex h-48 items-end gap-2 overflow-x-auto pb-2">
                  {bi.sales.dailyTrend.map((pt) => (
                    <div key={pt.date} className="flex min-w-[28px] flex-1 flex-col items-center gap-1">
                      <div
                        className="w-full rounded-t bg-brand-600 transition hover:bg-brand-700"
                        style={{ height: `${Math.max(8, Math.round((pt.revenue / maxRev) * 140))}px` }}
                        title={`${pt.date}: ${formatInr(pt.revenue)} (${pt.orders} orders)`}
                      />
                      <span className="text-[10px] text-slate-400">{pt.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card p-5">
              <h2 className="text-sm font-semibold text-slate-900">Category Revenue</h2>
              <div className="mt-3 space-y-2.5">
                {bi.sales.categorySales.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">No category sales yet.</p>
                ) : (
                  bi.sales.categorySales.slice(0, 6).map((c) => (
                    <div key={c.category}>
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700">{c.category}</span>
                        <span className="font-semibold text-slate-900">{formatInr(c.revenue)}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.round((c.revenue / maxCat) * 100)}%` }} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Recommendations List */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {bi.decisionEngine.recommendations.map((rec) => (
              <div key={rec.id} className={`rounded-xl border p-4 ${PRIORITY_STYLE[rec.priority] || PRIORITY_STYLE.low}`}>
                <div className="mb-1 flex items-center justify-between text-xs font-bold uppercase">
                  <span className="inline-flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" /> {rec.category}
                  </span>
                  <span>{rec.priority}</span>
                </div>
                <p className="text-sm font-semibold">{rec.headline}</p>
                <p className="mt-1 text-xs opacity-90">{rec.action}</p>
              </div>
            ))}
          </div>

          {/* Operational Breakdown */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="card p-5 text-sm">
              <p className="mb-2 flex items-center gap-1.5 font-semibold text-slate-900">
                <Tractor className="h-4 w-4 text-brand-600" /> Procurement &amp; Farmers
              </p>
              <div className="space-y-1 text-xs text-slate-600">
                <div className="flex justify-between"><span>Active Farmers</span><strong>{bi.procurement.activeFarmers}</strong></div>
                <div className="flex justify-between"><span>Period Spend</span><strong>{formatInr(bi.procurement.spend)}</strong></div>
                <div className="flex justify-between"><span>Pending Payables</span><strong className="text-amber-700">{formatInr(bi.procurement.pendingPayables)}</strong></div>
              </div>
            </div>
            <div className="card p-5 text-sm">
              <p className="mb-2 font-semibold text-slate-900">Inventory Health</p>
              <div className="space-y-1 text-xs text-slate-600">
                <div className="flex justify-between"><span>Stock Value</span><strong>{formatInr(bi.inventory.inventoryValue)}</strong></div>
                <div className="flex justify-between"><span>Low / Out of Stock</span><strong className="text-rose-700">{bi.inventory.lowStockCount} / {bi.inventory.outOfStockCount}</strong></div>
                <div className="flex justify-between"><span>Expiring (&lt;48h)</span><strong>{bi.inventory.expiringBatchCount}</strong></div>
              </div>
            </div>
            <div className="card p-5 text-sm">
              <p className="mb-2 font-semibold text-slate-900">Delivery Performance</p>
              <div className="space-y-1 text-xs text-slate-600">
                <div className="flex justify-between"><span>Completed</span><strong className="text-emerald-700">{bi.delivery.successful}</strong></div>
                <div className="flex justify-between"><span>Failed</span><strong className="text-rose-700">{bi.delivery.failed}</strong></div>
                <div className="flex justify-between"><span>COD Collected</span><strong>{formatInr(bi.delivery.codCollected)}</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
