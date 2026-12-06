import { amiri } from '@/lib/faith/fonts';

export default function FaithLayout({ children }: { children: React.ReactNode }) {
  return <div className={`faith-app ${amiri.variable}`}>{children}</div>;
}
