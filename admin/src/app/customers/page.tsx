'use client';

import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate } from '@/lib/api';

interface Customer {
  _id: string;
  name: string;
  phone?: string;
  email?: string;
  isActive: boolean;
  addresses?: Array<{ city: string; pincode: string }>;
  createdAt: string;
}

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [q, setQ] = useState('');

  const load = async () => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    const data = await apiRequest<Customer[]>(`/admin/customers?${params.toString()}`);
    setCustomers(data || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleStatus = async (c: Customer) => {
    await apiRequest(`/admin/customers/${c._id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !c.isActive }),
    });
    await load();
  };

  return (
    <AdminShell title="Customers" subtitle="Consumer directory, saved locations & account controls">
      <div className="mb-4 flex gap-2">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className="input pl-9" placeholder="Search name, phone, email..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void load()} />
        </div>
        <button type="button" onClick={load} className="btn-primary">Search</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Name</th>
              <th className="th">Contact</th>
              <th className="th">Addresses</th>
              <th className="th">Joined</th>
              <th className="th">Status</th>
              <th className="th">Action</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c._id}>
                <td className="td font-medium text-slate-900">{c.name}</td>
                <td className="td text-xs"><div>{c.phone}</div><div className="text-slate-500">{c.email ?? '—'}</div></td>
                <td className="td text-xs">{c.addresses?.length ?? 0} saved</td>
                <td className="td text-xs">{formatDate(c.createdAt)}</td>
                <td className="td"><StatusBadge status={c.isActive ? 'active' : 'suspended'} /></td>
                <td className="td">
                  <button type="button" className={c.isActive ? 'btn-danger py-1 text-xs' : 'btn-primary py-1 text-xs'} onClick={() => void toggleStatus(c)}>
                    {c.isActive ? 'Suspend' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
