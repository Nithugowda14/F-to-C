'use client';

import { useEffect, useState } from 'react';
import { Save, Plus } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest, formatDate } from '@/lib/api';

interface SettingsData {
  businessName: string;
  supportPhone: string;
  supportEmail: string;
  codEnabled: boolean;
  codMaxOrderAmount: number;
  onlinePaymentEnabled: boolean;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  minOrderAmount: number;
  cancellationWindowMinutes: number;
  serviceablePincodes: string[];
}

interface StaffUser {
  _id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
}

interface AuditEntry {
  _id: string;
  actorRole?: string;
  action: string;
  resource: string;
  resourceId?: string;
  ip?: string;
  createdAt: string;
}

export default function SettingsPage() {
  const [tab, setTab] = useState<'business' | 'rbac' | 'audit'>('business');
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [audits, setAudits] = useState<AuditEntry[]>([]);
  const [msg, setMsg] = useState('');
  const [newStaff, setNewStaff] = useState({ name: '', email: '', password: '', role: 'ops_manager' });

  const load = async () => {
    const [s, u, a] = await Promise.all([
      apiRequest<SettingsData>('/admin/settings'),
      apiRequest<StaffUser[]>('/admin/users').catch(() => []),
      apiRequest<AuditEntry[]>('/admin/audit-logs').catch(() => []),
    ]);
    setSettings(s);
    setStaff(u || []);
    setAudits(a || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    await apiRequest('/admin/settings', { method: 'PATCH', body: JSON.stringify(settings) });
    setMsg('Business settings saved & cache invalidated.');
  };

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/admin/users', { method: 'POST', body: JSON.stringify(newStaff) });
    setNewStaff({ name: '', email: '', password: '', role: 'ops_manager' });
    setMsg('Staff account created.');
    await load();
  };

  return (
    <AdminShell title="Roles, Settings &amp; Audit Logs" subtitle="Business rules, RBAC team access & immutable activity monitoring">
      <div className="mb-4 flex gap-2">
        <button type="button" onClick={() => setTab('business')} className={tab === 'business' ? 'btn-primary' : 'btn-secondary'}>Business Settings</button>
        <button type="button" onClick={() => setTab('rbac')} className={tab === 'rbac' ? 'btn-primary' : 'btn-secondary'}>Admin Users &amp; RBAC</button>
        <button type="button" onClick={() => setTab('audit')} className={tab === 'audit' ? 'btn-primary' : 'btn-secondary'}>Audit Logs</button>
      </div>

      {msg && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{msg}</div>}

      {tab === 'business' && settings && (
        <form onSubmit={saveSettings} className="card grid grid-cols-1 gap-4 p-6 md:grid-cols-2">
          <div><label className="label">Business Name</label><input className="input" value={settings.businessName} onChange={(e) => setSettings({ ...settings, businessName: e.target.value })} /></div>
          <div><label className="label">Support Phone</label><input className="input" value={settings.supportPhone} onChange={(e) => setSettings({ ...settings, supportPhone: e.target.value })} /></div>
          <div><label className="label">Support Email</label><input className="input" value={settings.supportEmail} onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })} /></div>
          <div><label className="label">Min Order Amount (₹)</label><input type="number" className="input" value={settings.minOrderAmount} onChange={(e) => setSettings({ ...settings, minOrderAmount: Number(e.target.value) })} /></div>
          <div><label className="label">Delivery Fee (₹)</label><input type="number" className="input" value={settings.deliveryFee} onChange={(e) => setSettings({ ...settings, deliveryFee: Number(e.target.value) })} /></div>
          <div><label className="label">Free Delivery Threshold (₹)</label><input type="number" className="input" value={settings.freeDeliveryThreshold} onChange={(e) => setSettings({ ...settings, freeDeliveryThreshold: Number(e.target.value) })} /></div>
          <div><label className="label">COD Max Order (₹)</label><input type="number" className="input" value={settings.codMaxOrderAmount} onChange={(e) => setSettings({ ...settings, codMaxOrderAmount: Number(e.target.value) })} /></div>
          <div><label className="label">Cancel Window (minutes)</label><input type="number" className="input" value={settings.cancellationWindowMinutes} onChange={(e) => setSettings({ ...settings, cancellationWindowMinutes: Number(e.target.value) })} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.codEnabled} onChange={(e) => setSettings({ ...settings, codEnabled: e.target.checked })} /> Enable Cash on Delivery (COD)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.onlinePaymentEnabled} onChange={(e) => setSettings({ ...settings, onlinePaymentEnabled: e.target.checked })} /> Enable Online Payments</label>
          <div className="md:col-span-2 flex justify-end">
            <button type="submit" className="btn-primary"><Save className="h-4 w-4" /> Save Settings</button>
          </div>
        </form>
      )}

      {tab === 'rbac' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="card overflow-x-auto lg:col-span-2">
            <table className="w-full">
              <thead><tr><th className="th">Name</th><th className="th">Email</th><th className="th">Role</th><th className="th">Status</th></tr></thead>
              <tbody>
                {staff.map((u) => (
                  <tr key={u._id}>
                    <td className="td font-medium">{u.name}</td>
                    <td className="td text-xs">{u.email}</td>
                    <td className="td text-xs capitalize">{u.role.replace(/_/g, ' ')}</td>
                    <td className="td"><StatusBadge status={u.isActive ? 'active' : 'inactive'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form onSubmit={addStaff} className="card space-y-3 p-5">
            <h2 className="font-semibold">Add Staff / Rider</h2>
            <div><label className="label">Name</label><input required className="input" value={newStaff.name} onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })} /></div>
            <div><label className="label">Email</label><input required type="email" className="input" value={newStaff.email} onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })} /></div>
            <div><label className="label">Password (min 8)</label><input required minLength={8} type="password" className="input" value={newStaff.password} onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })} /></div>
            <div>
              <label className="label">Role</label>
              <select className="input" value={newStaff.role} onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}>
                <option value="ops_manager">Ops Manager</option>
                <option value="procurement_officer">Procurement Officer</option>
                <option value="warehouse_staff">Warehouse Staff</option>
                <option value="dispatcher">Dispatcher</option>
                <option value="support_agent">Support Agent</option>
                <option value="analyst">Analyst</option>
                <option value="rider">Rider</option>
                <option value="super_admin">Super Admin</option>
              </select>
            </div>
            <button type="submit" className="btn-primary w-full"><Plus className="h-4 w-4" /> Create Account</button>
          </form>
        </div>
      )}

      {tab === 'audit' && (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead><tr><th className="th">Time</th><th className="th">Role</th><th className="th">Action</th><th className="th">Resource</th><th className="th">IP</th></tr></thead>
            <tbody>
              {audits.map((a) => (
                <tr key={a._id}>
                  <td className="td text-xs">{formatDate(a.createdAt)}</td>
                  <td className="td text-xs capitalize">{a.actorRole?.replace(/_/g, ' ') ?? 'system'}</td>
                  <td className="td font-mono text-xs">{a.action}</td>
                  <td className="td text-xs">{a.resource} ({a.resourceId?.slice(-6) ?? '—'})</td>
                  <td className="td text-xs">{a.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminShell>
  );
}
