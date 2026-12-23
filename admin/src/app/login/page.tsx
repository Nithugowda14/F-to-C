'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Leaf } from 'lucide-react';
import { apiRequest, AuthUser, saveAuthSession } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        user: AuthUser;
      }>('/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      saveAuthSession(data.accessToken, data.refreshToken, data.user);
      router.replace(data.user.role === 'rider' ? '/rider' : '/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(16,185,129,.24),transparent_32%),radial-gradient(circle_at_82%_80%,rgba(110,231,183,.22),transparent_30%),linear-gradient(135deg,#052e16,#064e3b,#0f766e)]" />
      <div className="absolute -left-20 -top-20 h-72 w-72 rounded-full bg-emerald-300/20 blur-3xl" />
      <div className="glass-panel relative w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-lg">
            <Leaf className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">FarmFresh Direct</h1>
            <p className="text-xs text-slate-500">Operations &amp; Administration Console</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="label">
              Username or Staff Email
            </label>
            <input
              id="email"
              type="text"
              required
              autoComplete="username"
              className="input"
              placeholder="Enter username or staff email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="password" className="label">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              className="input"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
            {loading ? 'Signing in...' : 'Sign in to Console'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-slate-500">
          Delivery rider?{' '}
          <button type="button" className="font-semibold text-brand-700" onClick={() => router.push('/rider/login')}>
            Use the rider portal
          </button>
        </p>

        <p className="mt-6 text-center text-xs text-slate-400">
          Secured with JWT rotation &amp; Role-Based Access Control
        </p>
      </div>
    </div>
  );
}
