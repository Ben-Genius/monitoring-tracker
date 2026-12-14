import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useCan } from '@/hooks/usePermissions';
import { canOpenPage } from '@/lib/pageAccess';
import { homePath } from '@/lib/permissions';
import LoadingSpinner from '@/components/common/LoadingSpinner';

/** Opens the page only for people allowed to see it (src/lib/pageAccess.ts); others go to their home page. */
export default function PageGuard({ path, children }: { path: string; children: ReactNode }) {
    const { user } = useAuth();
    const { can, mightDo, ready } = useCan();
    if (!ready) return <div className="flex justify-center py-24"><LoadingSpinner size="md" /></div>;
    if (!canOpenPage(path, user, { can, mightDo })) return <Navigate to={homePath(user)} replace />;
    return <>{children}</>;
}
