import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Emergency response update | SmartRescue',
  robots: { index: false, follow: false },
};

export default function TrackingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
