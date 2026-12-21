'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getStoredUser } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();
  useEffect(() => {
    const user = getStoredUser();
    if (!user) router.replace('/login');
    else router.replace(user.role === 'rider' ? '/rider' : '/dashboard');
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <p className="text-sm text-slate-500">Redirecting...</p>
    </div>
  );
}
