'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bike, Eye, EyeOff } from 'lucide-react';
import { apiRequest, AuthUser, saveAuthSession } from '@/lib/api';

export default function RiderLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        user: AuthUser;
      }>('/auth/rider/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (data.user.role !== 'rider') {
        throw new Error('This login is only for delivery riders.');
      }
      saveAuthSession(data.accessToken, data.refreshToken, data.user);
      router.replace('/rider');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rider sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_20%,rgba(110,231,183,.28),transparent_28%),radial-gradient(circle_at_85%_75%,rgba(16,185,129,.22),transparent_32%),linear-gradient(145deg,#052e16,#064e3b,#0f172a)]" />
      <div className="glass-panel relative w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <Bike className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Rider Delivery Portal</h1>
            <p className="text-xs text-slate-500">Assigned deliveries only</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="rider-email" className="label">Rider Email</label>
            <input
              id="rider-email"
              type="email"
              required
              autoComplete="username"
              className="input"
              placeholder="rider@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="rider-password" className="label">Password</label>
            <div className="relative">
              <input
                id="rider-password"
                type={passwordVisible ? 'text' : 'password'}
                required
                autoComplete="current-password"
                className="input pr-10"
                placeholder="••••••••"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                type="button"
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500"
                onClick={() => setPasswordVisible((visible) => !visible)}
                aria-label={passwordVisible ? 'Hide password' : 'Show password'}
              >
                {passwordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
            {loading ? 'Signing in...' : 'Sign in to Rider Portal'}
          </button>
        </form>
      </div>
    </div>
  );
}
