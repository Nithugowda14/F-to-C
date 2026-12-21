import { Order } from '../models/Order';
import { Product } from '../models/Product';
import { User } from '../models/User';
import { Farmer } from '../models/Farmer';
import { Procurement } from '../models/Procurement';
import { InventoryBatch } from '../models/InventoryBatch';
import { StockAdjustment } from '../models/StockAdjustment';

export type BiRangeKey =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom';

export interface DecisionRecommendation {
  id: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  category: 'inventory' | 'margin' | 'wastage' | 'retention' | 'delivery' | 'procurement';
  headline: string;
  issue: string;
  metrics: Record<string, number | string>;
  action: string;
  expectedImpact: string;
  reason: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pctChange(curr: number, prev: number): number {
  if (prev === 0) return curr > 0 ? 100 : 0;
  return round2(((curr - prev) / prev) * 100);
}

export function resolveDateRange(range: string, customFrom?: string, customTo?: string) {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  let from = startOfDay(new Date(now.getTime() - 29 * 86400000));
  let to = endOfDay(now);

  switch (range) {
    case 'today':
      from = startOfDay(now);
      break;
    case 'yesterday': {
      const y = new Date(now.getTime() - 86400000);
      from = startOfDay(y);
      to = endOfDay(y);
      break;
    }
    case '7d':
      from = startOfDay(new Date(now.getTime() - 6 * 86400000));
      break;
    case '30d':
      from = startOfDay(new Date(now.getTime() - 29 * 86400000));
      break;
    case '90d':
      from = startOfDay(new Date(now.getTime() - 89 * 86400000));
      break;
    case 'this_month':
      from = new Date(now.getFullYear(), now.getMonth(), 1);
      break;
    case 'last_month':
      from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      to = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      break;
    case 'this_year':
      from = new Date(now.getFullYear(), 0, 1);
      break;
    case 'custom':
      if (customFrom) from = startOfDay(new Date(customFrom));
      if (customTo) to = endOfDay(new Date(customTo));
      break;
  }

  const spanMs = Math.max(86400000, to.getTime() - from.getTime() + 1);
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - spanMs + 1);

  return { from, to, prevFrom, prevTo, range };
}

export async function computeBusinessIntelligence(range: string, customFrom?: string, customTo?: string) {
  const { from, to, prevFrom, prevTo } = resolveDateRange(range, customFrom, customTo);

  const [
    currOrders,
    prevOrders,
    products,
    allCustomers,
    farmers,
    procurements,
    expiringBatches,
    wastageRows,
  ] = await Promise.all([
    Order.find({ createdAt: { $gte: from, $lte: to } }).lean(),
    Order.find({ createdAt: { $gte: prevFrom, $lte: prevTo } }).lean(),
    Product.find({ isActive: true }).populate('categoryId', 'name slug').lean(),
    User.find({ role: 'customer', isDeleted: false }).select('_id createdAt').lean(),
    Farmer.find({ status: 'active' }).lean(),
    Procurement.find({ procurementDate: { $gte: from, $lte: to } }).lean(),
    InventoryBatch.find({ status: 'active', expiresAt: { $lte: new Date(Date.now() + 48 * 3600 * 1000) } })
      .populate('productId', 'name unit sellingPrice purchasePrice')
      .lean(),
    StockAdjustment.find({ type: { $in: ['wastage', 'damage', 'expiry'] }, createdAt: { $gte: from, $lte: to } }).lean(),
  ]);

  const productCostMap = new Map(products.map((p) => [String(p._id), p]));

  const summarizeOrders = (orders: typeof currOrders) => {
    const active = orders.filter((o) => !['cancelled', 'refunded'].includes(o.status));
    const refunded = orders.filter((o) => o.status === 'refunded');
    const grossSales = round2(active.reduce((s, o) => s + (o.pricing?.subtotal ?? 0), 0));
    const discounts = round2(active.reduce((s, o) => s + (o.pricing?.discount ?? 0), 0));
    const refunds = round2(refunded.reduce((s, o) => s + (o.payment?.refundAmount ?? o.pricing?.grandTotal ?? 0), 0));
    const deliveryRevenue = round2(active.reduce((s, o) => s + (o.pricing?.deliveryFee ?? 0), 0));
    const netRevenue = round2(Math.max(0, grossSales - discounts + deliveryRevenue - refunds));
    const cogs = round2(
      active.reduce((sum, o) => {
        return (
          sum +
          (o.items ?? []).reduce((is, it) => {
            const prod = productCostMap.get(String(it.productId));
            return is + (prod?.purchasePrice ?? 0) * (it.quantity ?? 0);
          }, 0)
        );
      }, 0),
    );
    const grossProfit = round2(netRevenue - cogs);
    const profitMargin = netRevenue > 0 ? round2((grossProfit / netRevenue) * 100) : 0;
    const aov = active.length > 0 ? round2(netRevenue / active.length) : 0;
    return {
      totalOrders: orders.length,
      activeOrders: active.length,
      grossSales,
      discounts,
      refunds,
      netRevenue,
      cogs,
      grossProfit,
      profitMargin,
      aov,
    };
  };

  const curr = summarizeOrders(currOrders);
  const prev = summarizeOrders(prevOrders);

  // Customer analytics
  const buyersInPeriod = new Set(currOrders.filter((o) => !['cancelled', 'refunded'].includes(o.status)).map((o) => String(o.customerId)));
  const newCustomers = allCustomers.filter((c) => c.createdAt >= from && c.createdAt <= to).length;
  const returningCustomers = Math.max(0, buyersInPeriod.size - newCustomers);
  const retentionRate = allCustomers.length > 0 ? round2((returningCustomers / Math.max(1, buyersInPeriod.size)) * 100) : 0;

  // Product & Category sales
  const prodStats = new Map<string, { id: string; name: string; revenue: number; qty: number; profit: number; category: string }>();
  const catStats = new Map<string, number>();
  const dailyTrendMap = new Map<string, { date: string; revenue: number; orders: number }>();

  for (const o of currOrders) {
    if (['cancelled', 'refunded'].includes(o.status)) continue;
    const dayKey = o.createdAt.toISOString().slice(0, 10);
    const day = dailyTrendMap.get(dayKey) ?? { date: dayKey, revenue: 0, orders: 0 };
    day.revenue = round2(day.revenue + (o.pricing?.grandTotal ?? 0));
    day.orders += 1;
    dailyTrendMap.set(dayKey, day);

    for (const it of o.items ?? []) {
      const pid = String(it.productId);
      const prod = productCostMap.get(pid);
      const catName = (prod?.categoryId as unknown as { name?: string })?.name ?? 'Other';
      const lineRev = it.lineSubtotal ?? it.unitPrice * it.quantity;
      const lineCost = (prod?.purchasePrice ?? 0) * it.quantity;
      const cur = prodStats.get(pid) ?? { id: pid, name: it.name, revenue: 0, qty: 0, profit: 0, category: catName };
      cur.revenue = round2(cur.revenue + lineRev);
      cur.qty = round2(cur.qty + it.quantity);
      cur.profit = round2(cur.profit + (lineRev - lineCost));
      prodStats.set(pid, cur);
      catStats.set(catName, round2((catStats.get(catName) ?? 0) + lineRev));
    }
  }

  const productPerf = Array.from(prodStats.values());
  const topProducts = [...productPerf].sort((a, b) => b.revenue - a.revenue).slice(0, 10);
  const mostProfitable = [...productPerf].sort((a, b) => b.profit - a.profit).slice(0, 10);
  const categorySales = Array.from(catStats.entries())
    .map(([category, revenue]) => ({ category, revenue }))
    .sort((a, b) => b.revenue - a.revenue);

  // Inventory analytics
  const lowStock = products.filter((p) => p.availableStock > 0 && p.availableStock <= p.lowStockThreshold);
  const outOfStock = products.filter((p) => p.availableStock <= 0);
  const inventoryValue = round2(products.reduce((s, p) => s + p.availableStock * p.purchasePrice, 0));
  const wastageCost = round2(wastageRows.reduce((s, w) => s + (w.costImpact ?? 0), 0));

  // Procurement analytics
  const procSpend = round2(procurements.reduce((s, p) => s + (p.totalPayableCost > 0 ? p.totalPayableCost : p.totalEstimatedCost), 0));
  const procPaid = round2(procurements.reduce((s, p) => s + (p.paidAmount ?? 0), 0));
  const procPayables = round2(Math.max(0, procSpend - procPaid));

  // Delivery analytics
  const delivered = currOrders.filter((o) => o.status === 'delivered');
  const failed = currOrders.filter((o) => o.status === 'failed_delivery');
  const codCollected = round2(
    delivered.filter((o) => o.payment?.method === 'cod' && o.payment?.status === 'paid').reduce((s, o) => s + (o.pricing?.grandTotal ?? 0), 0),
  );

  // Rule-Based Business Decision Engine (REAL DATA ONLY)
  const recommendations: DecisionRecommendation[] = [];

  if (outOfStock.length > 0) {
    const p = outOfStock[0];
    recommendations.push({
      id: `oos-${p._id}`,
      priority: 'critical',
      category: 'inventory',
      headline: `Restock ${p.name} immediately because it is completely out of stock and blocking customer orders.`,
      issue: `${outOfStock.length} active SKU(s) have zero sellable stock.`,
      metrics: { outOfStockCount: outOfStock.length, sku: p.sku, availableStock: 0 },
      action: `Create a priority farmer purchase order for ${p.name} (${p.sku}) and verify receiving in QC.`,
      expectedImpact: 'Restores product availability and prevents lost checkout conversions.',
      reason: 'Zero-stock active SKUs reduce basket conversion and repeat customer trust.',
    });
  }

  if (lowStock.length > 0) {
    const sorted = [...lowStock].sort((a, b) => a.availableStock / Math.max(1, a.lowStockThreshold) - b.availableStock / Math.max(1, b.lowStockThreshold));
    const p = sorted[0];
    recommendations.push({
      id: `low-${p._id}`,
      priority: 'high',
      category: 'inventory',
      headline: `Replenish ${p.name} inventory today because available stock (${p.availableStock} ${p.unit}) is below its reorder threshold (${p.lowStockThreshold} ${p.unit}).`,
      issue: `${lowStock.length} SKU(s) are below minimum stock threshold.`,
      metrics: { product: p.name, availableStock: p.availableStock, threshold: p.lowStockThreshold, lowStockTotal: lowStock.length },
      action: `Raise a procurement PO for ${Math.max(p.lowStockThreshold * 3, 50)} ${p.unit} of ${p.name}.`,
      expectedImpact: 'Prevents imminent stockouts during peak morning/evening delivery windows.',
      reason: 'Stock has dropped below the configured safety buffer.',
    });
  }

  if (expiringBatches.length > 0) {
    const b = expiringBatches[0];
    const prod = b.productId as unknown as { name?: string; unit?: string; sellingPrice?: number };
    const atRiskValue = round2(b.remainingQty * (prod?.sellingPrice ?? b.unitCost));
    recommendations.push({
      id: `exp-${b._id}`,
      priority: 'high',
      category: 'wastage',
      headline: `Promote ${prod?.name ?? 'expiring produce'} before batch ${b.batchCode} expires within 48 hours to prevent wastage loss.`,
      issue: `${expiringBatches.length} active batch(es) expire within 48 hours.`,
      metrics: { batchCode: b.batchCode, remainingQty: b.remainingQty, estimatedValueAtRisk: atRiskValue },
      action: `Launch a limited-time coupon or bundle discount on ${prod?.name ?? 'expiring stock'}.`,
      expectedImpact: 'Recovers working capital and reduces perishable spoilage write-offs.',
      reason: 'Batch expiration falls within the 48-hour FEFO risk window.',
    });
  }

  const lowMarginProducts = products.filter((p) => p.sellingPrice > 0 && ((p.sellingPrice - p.purchasePrice) / p.sellingPrice) * 100 < 20);
  if (lowMarginProducts.length > 0) {
    const p = lowMarginProducts.sort((a, b) => (a.sellingPrice - a.purchasePrice) / a.sellingPrice - (b.sellingPrice - b.purchasePrice) / b.sellingPrice)[0];
    const margin = round2(((p.sellingPrice - p.purchasePrice) / p.sellingPrice) * 100);
    recommendations.push({
      id: `margin-${p._id}`,
      priority: 'medium',
      category: 'margin',
      headline: `Review ${p.name} procurement cost and selling price because its gross margin is only ${margin}%.`,
      issue: `${lowMarginProducts.length} SKU(s) operate below a 20% gross margin target.`,
      metrics: { product: p.name, purchasePrice: p.purchasePrice, sellingPrice: p.sellingPrice, marginPct: margin },
      action: `Negotiate bulk farm-gate rates or adjust selling price closer to MRP (₹${p.mrp}).`,
      expectedImpact: 'Improves gross profit per order without hurting volume on staple SKUs.',
      reason: 'Thin margins leave little buffer for wastage and last-mile delivery costs.',
    });
  }

  if (failed.length > 0) {
    recommendations.push({
      id: 'delivery-failures',
      priority: 'high',
      category: 'delivery',
      headline: `Investigate ${failed.length} failed delivery attempt(s) to tighten slot confirmation and call-before-arrival compliance.`,
      issue: `${failed.length} failed deliveries recorded in selected period.`,
      metrics: { failedDeliveries: failed.length, deliveredCount: delivered.length },
      action: 'Review rider failure notes and enable pre-dispatch confirmation calls.',
      expectedImpact: 'Lowers repeat dispatch costs and perishable return damage.',
      reason: 'Failed last-mile runs double delivery cost and degrade customer retention.',
    });
  }

  if (procPayables > 0) {
    recommendations.push({
      id: 'farmer-payables',
      priority: 'medium',
      category: 'procurement',
      headline: `Clear ₹${procPayables.toLocaleString('en-IN')} in pending farmer payables to protect direct-farm supply continuity.`,
      issue: 'Outstanding farmer purchase invoices remain unpaid for this period.',
      metrics: { pendingPayables: procPayables, totalSpend: procSpend },
      action: 'Verify received QC quantities and settle pending farmer payouts via bank/UPI.',
      expectedImpact: 'Maintains priority morning harvest access from partner farms.',
      reason: 'On-time payouts are a primary differentiator in direct farmer-to-consumer sourcing.',
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      id: 'insufficient-data',
      priority: 'low',
      category: 'retention',
      headline: curr.activeOrders === 0
        ? 'Insufficient order data in this date range to generate demand recommendations — keep capturing real customer orders.'
        : 'Operations look healthy across stock, margins, and delivery — focus on growing repeat customer orders.',
      issue: curr.activeOrders === 0 ? 'No active orders recorded in selected period.' : 'No critical operational exceptions triggered.',
      metrics: { activeOrders: curr.activeOrders, lowStockCount: lowStock.length },
      action: 'Widen the date filter or activate promotional coupons to gather fresh demand signal.',
      expectedImpact: 'Improves forecast accuracy and repeat order rate.',
      reason: 'Decision engine never invents synthetic metrics when no anomaly exists.',
    });
  }

  return {
    range: { key: range, from: from.toISOString(), to: to.toISOString() },
    financials: {
      ...curr,
      procurementCost: procSpend,
      wastageCost,
      deliveryExpenses: 0,
      deliveryExpenseNote: 'Configure per-order rider cost in Business Settings to compute net operating profit.',
    },
    comparisons: {
      revenuePct: pctChange(curr.netRevenue, prev.netRevenue),
      ordersPct: pctChange(curr.activeOrders, prev.activeOrders),
      aovPct: pctChange(curr.aov, prev.aov),
      profitPct: pctChange(curr.grossProfit, prev.grossProfit),
      previousPeriod: prev,
    },
    customers: {
      totalCustomers: allCustomers.length,
      newCustomers,
      returningCustomers,
      retentionRate,
      avgSpendPerBuyer: buyersInPeriod.size > 0 ? round2(curr.netRevenue / buyersInPeriod.size) : 0,
    },
    sales: {
      dailyTrend: Array.from(dailyTrendMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      categorySales,
      topProducts,
      mostProfitable,
    },
    inventory: {
      totalSkus: products.length,
      inventoryValue,
      lowStockCount: lowStock.length,
      outOfStockCount: outOfStock.length,
      expiringBatchCount: expiringBatches.length,
      wastageCost,
    },
    procurement: {
      activeFarmers: farmers.length,
      totalOrders: procurements.length,
      spend: procSpend,
      paid: procPaid,
      pendingPayables: procPayables,
    },
    delivery: {
      totalDeliveries: delivered.length + failed.length,
      successful: delivered.length,
      failed: failed.length,
      codCollected,
    },
    decisionEngine: {
      primary: recommendations[0],
      recommendations,
      generatedAt: new Date().toISOString(),
    },
  };
}
