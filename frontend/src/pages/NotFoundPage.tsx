import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/States';

export function NotFoundPage() {
  return (
    <div className="card">
      <EmptyState
        title="Page not found"
        action={
          <Link to="/" className="btn">
            Go to overview
          </Link>
        }
      >
        The link may be outdated.
      </EmptyState>
    </div>
  );
}
