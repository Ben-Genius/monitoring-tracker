import { create } from 'zustand';
import { supabase } from '@/lib/supabase';

interface User {
    id: string;
    email: string;
    name: string;
    role: 'admin' | 'executive' | 'pa' | 'lead' | 'employee';
    company_id: string;
    organization_id?: string | null;
    /** Set when an admin turns off this person's access. */
    deactivated_at?: string | null;
    /** Their home company first, then any others an admin added (shared services). */
    company_ids?: string[];
}

/** The profile row plus the other companies the person works for. */
async function loadProfile(id: string): Promise<User | null> {
    const { data: profile } = await supabase.from('users').select('*').eq('id', id).single();
    if (!profile) return null;
    // Missing before the migration is applied: then they work for their home company only.
    const { data: extra } = await supabase.from('user_companies').select('company_id').eq('user_id', id);
    const home = (profile as User).company_id;
    const others = (extra ?? []).map(r => r.company_id as string).filter(c => c !== home);
    return { ...(profile as User), company_ids: [...(home ? [home] : []), ...others] };
}

/** The ban on the login blocks new sign-ins; this ends a session that is still open. */
const DEACTIVATED_MESSAGE = 'Your access to Commit has been turned off. Ask an admin if you think this is a mistake.';

interface AuthState {
    user: User | null;
    loading: boolean;
    initialized: boolean;
    /**
     * Set when Supabase authenticated the person but no matching row exists in
     * public.users. Without this the app looked signed-out while the session
     * was alive, so ProtectedRoute bounced to /login, App re-checked the
     * session, and the loop repeated. Surfacing it lets the UI say what is
     * actually wrong.
     */
    missingProfile: boolean;
    signIn: (email: string, password: string) => Promise<void>;
    signOut: () => Promise<void>;
    checkSession: () => Promise<void>;
    /** Subscribes to Supabase auth events. Returns an unsubscribe function. */
    subscribe: () => () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
    user: null,
    loading: true,
    initialized: false,
    missingProfile: false,

    checkSession: async () => {
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user) {
                // Fetch user profile
                const profile = await loadProfile(session.user.id);

                if (profile && (profile as User).deactivated_at) {
                    await supabase.auth.signOut();
                    set({ user: null, loading: false, initialized: true, missingProfile: false });
                    return;
                }

                if (profile) {
                    set({
                        user: profile as User,
                        loading: false,
                        initialized: true,
                        missingProfile: false,
                    });
                    return;
                }

                // Authenticated, but no profile row: a real state, not a
                // signed-out one. Redirecting to /login here would loop.
                set({
                    user: null,
                    loading: false,
                    initialized: true,
                    missingProfile: true,
                });
                return;
            }
        } catch (error) {
            console.error('Session check failed:', error);
        }
        set({ user: null, loading: false, initialized: true, missingProfile: false });
    },

    subscribe: () => {
        const { data } = supabase.auth.onAuthStateChange((event, session) => {
            // Supabase warns against awaiting inside this callback — it runs on
            // the internal lock and can deadlock. Defer any async work.
            if (event === 'SIGNED_OUT' || !session) {
                set({ user: null, loading: false, initialized: true, missingProfile: false });
                return;
            }

            if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
                setTimeout(() => {
                    void useAuthStore.getState().checkSession();
                }, 0);
            }
        });

        return () => data.subscription.unsubscribe();
    },

    signIn: async (email: string, password: string) => {
        set({ loading: true });
        try {
            const { data, error } = await supabase.auth.signInWithPassword({
                email,
                password,
            });

            // A deactivated login is banned at the auth server; say so plainly.
            if (error) throw /banned/i.test(error.message) ? new Error(DEACTIVATED_MESSAGE) : error;

            if (data.user) {
                const profile = await loadProfile(data.user.id);

                if (profile && (profile as User).deactivated_at) {
                    await supabase.auth.signOut();
                    set({ user: null, loading: false, missingProfile: false });
                    throw new Error(DEACTIVATED_MESSAGE);
                }

                if (profile) {
                    set({ user: profile as User, loading: false, missingProfile: false });
                } else {
                    // Signed in with no profile row. Reported explicitly rather
                    // than leaving the caller on a login screen that appears to
                    // have silently failed.
                    set({ loading: false, missingProfile: true });
                    throw new Error(
                        'Your account exists but has no profile in this workspace. Ask an admin to invite you.',
                    );
                }
            }
        } catch (error) {
            set({ loading: false });
            throw error;
        }
    },

    signOut: async () => {
        set({ loading: true });
        await supabase.auth.signOut();
        set({ user: null, loading: false, missingProfile: false });
    },
}));

export function useAuth() {
    const store = useAuthStore();
    return store;
}
