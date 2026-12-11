import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Smart Factory RFID Digital Twin | Production Choreography & ESPR DPP',
  description:
    'Interactive Industrial Digital Twin for 4-stage RFID/NFC production line tracking, piecewise efficiency analytics, supervisor stage bypass, and EU ESPR Digital Product Passports.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#060a12] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
