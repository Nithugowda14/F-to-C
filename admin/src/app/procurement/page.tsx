'use client';

import { useEffect, useState } from 'react';
import { Plus, ClipboardCheck } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate, formatInr } from '@/lib/api';

interface FarmerOpt { _id: string; name: string; farmName: string }
interface ProductOpt { _id: string; name: string; unit: string; purchasePrice: number }
interface PoRow {
  _id: string;
  purchaseOrderNumber: string;
  farmerId?: { name: string; farmName: string; farmerCode: string };
  harvestDate: string;
  procurementDate: string;
  status: string;
  paymentStatus: string;
  totalEstimatedCost: number;
  totalPayableCost: number;
  paidAmount: number;
  items: Array<{ productId: string; productName: string; unit: string; orderedQty: number; acceptedQty: number; rejectedQty: number; purchasePricePerUnit: number }>;
}

export default function ProcurementPage() {
  const [pos, setPos] = useState<PoRow[]>([]);
  const [farmers, setFarmers] = useState<FarmerOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [showPoForm, setShowPoForm] = useState(false);
  const [qcTarget, setQcTarget] = useState<PoRow | null>(null);
  const [msg, setMsg] = useState('');
  const [poForm, setPoForm] = useState({
    farmerId: '',
    productId: '',
    orderedQty: 50,
    purchasePricePerUnit: 20,
    harvestDate: new Date().toISOString().slice(0, 10),
    procurementDate: new Date().toISOString().slice(0, 10),
  });
  const [qcInput, setQcInput] = useState({ receivedQty: 50, acceptedQty: 48, rejectedQty: 2, grade: 'A', freshnessScore: 9, wastageReason: '' });

  const load = async () => {
    const [pList, fList, prodList] = await Promise.all([
      apiRequest<PoRow[]>('/farmers/procurements/list'),
      apiRequest<FarmerOpt[]>('/farmers'),
      apiRequest<ProductOpt[]>('/inventory/products'),
    ]);
    setPos(pList || []);
    setFarmers(fList || []);
    setProducts(prodList || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const createPo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/farmers/procurements', {
        method: 'POST',
        body: JSON.stringify({
          farmerId: poForm.farmerId,
          harvestDate: poForm.harvestDate,
          procurementDate: poForm.procurementDate,
          items: [{ productId: poForm.productId, orderedQty: Number(poForm.orderedQty), purchasePricePerUnit: Number(poForm.purchasePricePerUnit) }],
        }),
      });
      setMsg('Purchase order created.');
      setShowPoForm(false);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to create PO');
    }
  };

  const submitQc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qcTarget) return;
    const line = qcTarget.items[0];
    try {
      await apiRequest(`/farmers/procurements/${qcTarget._id}/receive-inspect`, {
        method: 'POST',
        body: JSON.stringify({
          items: [
            {
              productId: line.productId,
              receivedQty: Number(qcInput.receivedQty),
              acceptedQty: Number(qcInput.acceptedQty),
              rejectedQty: Number(qcInput.rejectedQty),
              grade: qcInput.grade,
              freshnessScore: Number(qcInput.freshnessScore),
              wastageReason: qcInput.wastageReason || undefined,
            },
          ],
        }),
      });
      setMsg(`QC completed for ${qcTarget.purchaseOrderNumber}. Batch created & inventory updated!`);
      setQcTarget(null);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'QC submission failed');
    }
  };

  const markPaid = async (po: PoRow) => {
    const due = po.totalPayableCost > 0 ? po.totalPayableCost : po.totalEstimatedCost;
    await apiRequest(`/farmers/procurements/${po._id}/payment`, {
      method: 'PATCH',
      body: JSON.stringify({ paidAmount: due, paymentReference: `UPI-${Date.now()}` }),
    });
    setMsg(`Marked ${po.purchaseOrderNumber} paid.`);
    await load();
  };

  return (
    <AdminShell
      title="Procurement &amp; Quality Receiving"
      subtitle="Create farmer purchase orders, inspect incoming produce & auto-create FEFO batches"
      actions={
        <button type="button" onClick={() => setShowPoForm((v) => !v)} className="btn-primary">
          <Plus className="h-4 w-4" /> New Purchase Order
        </button>
      }
    >
      {msg && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{msg}</div>}

      {showPoForm && (
        <form onSubmit={createPo} className="card mb-6 grid grid-cols-1 gap-3 p-5 md:grid-cols-3">
          <div>
            <label className="label">Farmer</label>
            <select required className="input" value={poForm.farmerId} onChange={(e) => setPoForm({ ...poForm, farmerId: e.target.value })}>
              <option value="">Select farmer...</option>
              {farmers.map((f) => <option key={f._id} value={f._id}>{f.name} ({f.farmName})</option>)}
            </select>
          </div>
          <div>
            <label className="label">Vegetable SKU</label>
            <select required className="input" value={poForm.productId} onChange={(e) => setPoForm({ ...poForm, productId: e.target.value })}>
              <option value="">Select vegetable...</option>
              {products.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.unit})</option>)}
            </select>
          </div>
          <div>
            <label className="label">Quantity</label>
            <input type="number" step="0.5" min="0.5" required className="input" value={poForm.orderedQty} onChange={(e) => setPoForm({ ...poForm, orderedQty: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">Purchase Price / Unit (₹)</label>
            <input type="number" step="0.5" min="0" required className="input" value={poForm.purchasePricePerUnit} onChange={(e) => setPoForm({ ...poForm, purchasePricePerUnit: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">Harvest Date</label>
            <input type="date" required className="input" value={poForm.harvestDate} onChange={(e) => setPoForm({ ...poForm, harvestDate: e.target.value })} />
          </div>
          <div>
            <label className="label">Procurement Date</label>
            <input type="date" required className="input" value={poForm.procurementDate} onChange={(e) => setPoForm({ ...poForm, procurementDate: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 md:col-span-3">
            <button type="button" className="btn-secondary" onClick={() => setShowPoForm(false)}>Cancel</button>
            <button type="submit" className="btn-primary">Create PO</button>
          </div>
        </form>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">PO #</th>
              <th className="th">Farmer</th>
              <th className="th">Produce</th>
              <th className="th">Cost / Payment</th>
              <th className="th">Status</th>
              <th className="th">Actions</th>
            </tr>
          </thead>
          <tbody>
            {pos.map((po) => (
              <tr key={po._id}>
                <td className="td">
                  <p className="font-mono text-xs font-semibold">{po.purchaseOrderNumber}</p>
                  <p className="text-xs text-slate-500">{formatDate(po.procurementDate)}</p>
                </td>
                <td className="td text-xs">
                  <p className="font-medium text-slate-900">{po.farmerId?.name}</p>
                  <p className="text-slate-500">{po.farmerId?.farmName}</p>
                </td>
                <td className="td text-xs">
                  {po.items.map((it, idx) => (
                    <div key={idx}>
                      {it.productName}: {it.orderedQty} {it.unit} (Acc: {it.acceptedQty} / Rej: {it.rejectedQty})
                    </div>
                  ))}
                </td>
                <td className="td text-xs">
                  <p className="font-semibold">{formatInr(po.totalPayableCost > 0 ? po.totalPayableCost : po.totalEstimatedCost)}</p>
                  <StatusBadge status={po.paymentStatus} />
                </td>
                <td className="td"><StatusBadge status={po.status} /></td>
                <td className="td space-y-1.5">
                  {['ordered', 'in_transit', 'arrived', 'inspecting'].includes(po.status) && (
                    <button
                      type="button"
                      className="btn-primary w-full py-1 text-xs"
                      onClick={() => {
                        const qty = po.items[0]?.orderedQty ?? 10;
                        setQcInput({ receivedQty: qty, acceptedQty: qty, rejectedQty: 0, grade: 'A', freshnessScore: 9, wastageReason: '' });
                        setQcTarget(po);
                      }}
                    >
                      <ClipboardCheck className="h-3.5 w-3.5" /> Receive &amp; QC
                    </button>
                  )}
                  {po.paymentStatus !== 'paid' && (
                    <button type="button" className="btn-secondary w-full py-1 text-xs" onClick={() => void markPaid(po)}>
                      Mark Paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {qcTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={submitQc} className="card w-full max-w-md space-y-3 p-6">
            <h2 className="text-lg font-semibold">QC Receiving — {qcTarget.purchaseOrderNumber}</h2>
            <p className="text-xs text-slate-500">Product: {qcTarget.items[0]?.productName}</p>
            <div className="grid grid-cols-3 gap-2">
              <div><label className="label">Received</label><input type="number" step="0.1" className="input" value={qcInput.receivedQty} onChange={(e) => setQcInput({ ...qcInput, receivedQty: Number(e.target.value) })} /></div>
              <div><label className="label">Accepted</label><input type="number" step="0.1" className="input" value={qcInput.acceptedQty} onChange={(e) => setQcInput({ ...qcInput, acceptedQty: Number(e.target.value), rejectedQty: Math.max(0, Math.round((qcInput.receivedQty - Number(e.target.value)) * 100) / 100) })} /></div>
              <div><label className="label">Rejected</label><input type="number" step="0.1" className="input" value={qcInput.rejectedQty} onChange={(e) => setQcInput({ ...qcInput, rejectedQty: Number(e.target.value) })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Grade</label>
                <select className="input" value={qcInput.grade} onChange={(e) => setQcInput({ ...qcInput, grade: e.target.value })}>
                  <option value="A">Grade A</option>
                  <option value="B">Grade B</option>
                  <option value="C">Grade C</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>
              <div><label className="label">Freshness (1-10)</label><input type="number" min={1} max={10} className="input" value={qcInput.freshnessScore} onChange={(e) => setQcInput({ ...qcInput, freshnessScore: Number(e.target.value) })} /></div>
            </div>
            <div><label className="label">Wastage Reason (if rejected)</label><input className="input" value={qcInput.wastageReason} onChange={(e) => setQcInput({ ...qcInput, wastageReason: e.target.value })} /></div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn-secondary" onClick={() => setQcTarget(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Approve &amp; Add Stock</button>
            </div>
          </form>
        </div>
      )}
    </AdminShell>
  );
}
