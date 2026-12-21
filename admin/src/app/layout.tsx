import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'FarmFresh Direct — Operations & Admin Panel',
  description: 'Farm-to-Consumer Vegetable E-commerce Platform Management Console',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
