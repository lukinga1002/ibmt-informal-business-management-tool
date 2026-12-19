import PublicTopBar from '@/components/public/PublicTopBar';
import PublicFooter from '@/components/public/PublicFooter';

/**
 * The public top bar (with the SW/EN switch) and footer around a page that
 * does not draw its own. Every public screen must let a visitor change language.
 */
export default function PublicFrame({ children }) {
  return (
    <div className="min-h-screen bg-background">
      <PublicTopBar />
      <main>{children}</main>
      <PublicFooter />
    </div>
  );
}
