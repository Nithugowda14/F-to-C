'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate } from '@/lib/api';

interface Ticket {
  _id: string;
  ticketNumber: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  createdAt: string;
  customerId?: { name: string; phone?: string };
  messages: Array<{ senderRole: string; body: string; at: string }>;
}

export default function SupportPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [active, setActive] = useState<Ticket | null>(null);
  const [reply, setReply] = useState('');
  const [nextStatus, setNextStatus] = useState<'in_progress' | 'resolved' | 'closed'>('resolved');

  const load = async () => {
    const data = await apiRequest<Ticket[]>('/admin/support/tickets');
    setTickets(data || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    await apiRequest(`/admin/support/tickets/${active._id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ body: reply, status: nextStatus }),
    });
    setReply('');
    setActive(null);
    await load();
  };

  return (
    <AdminShell title="Customer Support Tickets" subtitle="Resolve delivery, quality & payment issues">
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th">Ticket #</th>
              <th className="th">Customer</th>
              <th className="th">Subject / Category</th>
              <th className="th">Status</th>
              <th className="th">Date</th>
              <th className="th">Action</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => (
              <tr key={t._id}>
                <td className="td font-mono text-xs">{t.ticketNumber}</td>
                <td className="td text-xs">{t.customerId?.name} ({t.customerId?.phone})</td>
                <td className="td">
                  <p className="font-medium text-slate-900">{t.subject}</p>
                  <p className="text-xs capitalize text-slate-500">{t.category.replace(/_/g, ' ')}</p>
                </td>
                <td className="td"><StatusBadge status={t.status} /></td>
                <td className="td text-xs">{formatDate(t.createdAt)}</td>
                <td className="td">
                  <button type="button" className="btn-secondary py-1 text-xs" onClick={() => setActive(t)}>View / Reply</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={sendReply} className="card w-full max-w-lg space-y-3 p-6">
            <h2 className="font-semibold text-slate-900">{active.ticketNumber} — {active.subject}</h2>
            <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-3 text-xs">
              {active.messages.map((m, i) => (
                <div key={i} className="rounded bg-white p-2 shadow-sm">
                  <p className="font-semibold capitalize text-slate-600">{m.senderRole}</p>
                  <p className="mt-0.5 text-slate-800">{m.body}</p>
                </div>
              ))}
            </div>
            <div><label className="label">Reply</label><textarea required className="input" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} /></div>
            <div>
              <label className="label">Update Status</label>
              <select className="input" value={nextStatus} onChange={(e) => setNextStatus(e.target.value as 'in_progress' | 'resolved' | 'closed')}>
                <option value="in_progress">In Progress</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setActive(null)}>Close</button>
              <button type="submit" className="btn-primary">Send Reply</button>
            </div>
          </form>
        </div>
      )}
    </AdminShell>
  );
}
