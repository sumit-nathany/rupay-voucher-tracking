import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { Analytics } from '@vercel/analytics/next';
import './globals.css';

export const metadata: Metadata = {
  title: 'RuPay Voucher Tracker',
  description: 'Track RuPay card voucher benefits, holders and usage.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export const preferredRegion = 'bom1';

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body className="min-h-dvh font-sans antialiased">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
