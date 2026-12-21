'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { apiRequest, downloadCsvReport } from '@/lib/api';

const REPORT_TYPES = [
  { id: 'sales', label: 'Sales Report' },
  { id: 'procurement', label: 'Procurement Report' },
  { id: 'farmer-purchases', label: 'Farmer Purchase Report' },
  { id: 'inventory', label: 'Inventory Valuation' },
  { id: 'wastage', label: 'Wastage & Expiry' },
];

export default function ReportsPage() {
  const [type, setType] = useState('sales');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = async () => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const data = await apiRequest<{ headers: string[]; rows: Array<Record<string, unknown>> }>(`/admin/reports/${type}?${params.toString()}`);
    setHeaders(data?.headers || []);
    setRows(data?.rows || []);
  };

  useEffect(() => {
    void load();
  }, [type]);

  return (
    <AdminShell
      title="Reports &amp; Business Analytics"
      subtitle="Exportable formula-safe CSV records for finance & operations"
      actions={
        <button type="button" onClick={() => void downloadCsvReport(type, from, to)} className="btn-primary">
          <Download className="h-4 w-4" /> Export CSV
        </button>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Report Type</label>
          <select className="input w-56" value={type} onChange={(e) => setType(e.target.value)}>
            {REPORT_TYPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label">From</label>
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="label">To</label>
          <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <button type="button" onClick={load} className="btn-secondary">Run Report</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              {headers.map((h) => <th key={h} className="th">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={Math.max(1, headers.length)} className="td py-10 text-center text-slate-400">No records found for this range.</td></tr>
            ) : (
              rows.slice(0, 100).map((r, i) => (
                <tr key={i}>
                  {headers.map((h) => <td key={h} className="td text-xs">{String(r[h] ?? '')}</td>)}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
