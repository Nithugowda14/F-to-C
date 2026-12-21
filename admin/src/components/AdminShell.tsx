'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  ShoppingBag,
  Users,
  MessageSquare,
  Tractor,
  ClipboardList,
  Package,
  Boxes,
  Truck,
  Bike,
  Tag,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Leaf,
  CreditCard,
} from 'lucide-react';
import { apiRequest, AuthUser, clearAuthSession, getStoredUser, hasPermission } from '@/lib/api';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard:read' },
  { href: '/orders', label: 'Orders', icon: ShoppingBag, perm: 'orders:read' },
  { href: '/payments', label: 'PayPal Payments', icon: CreditCard, perm: 'orders:read' },
  { href: '/fulfillment', label: 'Fulfillment', icon: Boxes, perm: 'fulfillment:read' },
  { href: '/delivery', label: 'Delivery Ops', icon: Truck, perm: 'delivery:read' },
  { href: '/rider', label: 'Rider App View', icon: Bike, perm: 'rider:operate' },
  { href: '/farmers', label: 'Farmers', icon: Tractor, perm: 'farmers:read' },
  { href: '/procurement', label: 'Procurement & QC', icon: ClipboardList, perm: 'procurement:read' },
  { href: '/inventory', label: 'Catalog & Stock', icon: Package, perm: 'catalog:read' },
  { href: '/customers', label: 'Customers', icon: Users, perm: 'customers:read' },
  { href: '/support', label: 'Support Tickets', icon: MessageSquare, perm: 'support:read' },
  { href: '/promotions', label: 'Promotions', icon: Tag, perm: 'promotions:read' },
  { href: '/reports', label: 'Reports & CSV', icon: BarChart3, perm: 'reports:read' },
  { href: '/settings', label: 'Roles & Settings', icon: Settings, perm: 'settings:manage' },
];

export function AdminShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const stored = getStoredUser();
    if (!stored) {
      router.replace('/login');
      return;
    }
    setUser(stored);
  }, [router]);

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local sign-out
    }
    clearAuthSession();
    router.replace('/login');
  };

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">Loading operations console...</p>
      </div>
    );
  }

  const visibleLinks = NAV_ITEMS.filter((item) => hasPermission(user, item.perm));

  const renderNav = () => (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
      {visibleLinks.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setDrawerOpen(false)}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
              active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white">
            <Leaf className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold leading-tight text-slate-900">FarmFresh Direct</p>
            <p className="text-[11px] text-slate-500">Admin Console</p>
          </div>
        </div>
        {renderNav()}
        <div className="border-t border-slate-200 p-4">
          <div className="mb-3">
            <p className="truncate text-sm font-medium text-slate-900">{user.name}</p>
            <p className="truncate text-xs capitalize text-slate-500">{user.role.replace(/_/g, ' ')}</p>
          </div>
          <button type="button" onClick={handleLogout} className="btn-secondary w-full justify-center">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <aside className="relative flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <div className="flex items-center gap-2">
                <Leaf className="h-5 w-5 text-brand-600" />
                <span className="font-bold text-slate-900">FarmFresh Direct</span>
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close navigation">
                <X className="h-5 w-5 text-slate-600" />
              </button>
            </div>
            {renderNav()}
            <div className="border-t border-slate-200 p-4">
              <button type="button" onClick={handleLogout} className="btn-secondary w-full">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 sm:text-xl">{title}</h1>
              {subtitle && <p className="text-xs text-slate-500 sm:text-sm">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
