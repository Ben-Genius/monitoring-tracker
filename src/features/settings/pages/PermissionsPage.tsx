import { Fragment, useEffect, useMemo, useState } from 'react';
import { Navigate, Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { Check, Info, Loader2, Lock, RotateCcw, ShieldCheck } from 'lucide-react';

import { useAuth } from '@/features/auth/hooks/useAuth';
import { usePermissionSettings, useResetPermissions, useSavePermissions, type PermissionChange } from '@/hooks/usePermissions';
import {
    DEFAULT_SETTINGS, GRANTEES, GRANTEE_HINT, GRANTEE_LABEL, roleAllows,
    type CatalogueEntry, type Grantee, type PermissionKey, type PermissionSettings,
} from '@/lib/rolePermissions';
import { canAdminister } from '@/lib/permissions';
import { PAGE_WIDTH, PageHeader, Panel } from '@/components/ui/page-kit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DialogShell } from '@/components/ui/dialog-shell';
import { cn, formatRelativeTime } from '@/lib/utils';

/**
 * Settings → Roles and permissions. Admins choose what each role, and the
 * people running a project, may do. Edits collect in a draft and are saved
 * together, with a plain summary of what changes; the database enforces the
 * result (private.can), and every save is in the audit trail.
 */

const cellKey = (role: Grantee, perm: PermissionKey) => `${role}|${perm}`;

export default function PermissionsPage() {
    const { user } = useAuth();
    const isAdmin = canAdminister(user);
    const { data, isLoading, isError } = usePermissionSettings();
    const save = useSavePermissions();
    const reset = useResetPermissions();
    const [draft, setDraft] = useState<Record<string, boolean>>({});
    const [confirmReset, setConfirmReset] = useState(false);

    const settings: PermissionSettings = data && data.catalogue.length ? data : DEFAULT_SETTINGS;
    const areas = useMemo(() => {
        const out = new Map<string, CatalogueEntry[]>();
        [...settings.catalogue].sort((a, b) => a.sort - b.sort).forEach(c => out.set(c.area, [...(out.get(c.area) ?? []), c]));
        return [...out.entries()];
    }, [settings.catalogue]);

    // Unsaved changes; also warn before leaving the page with them.
    const changes: PermissionChange[] = useMemo(() => Object.entries(draft).map(([k, allowed]) => {
        const [role, permission] = k.split('|') as [Grantee, PermissionKey];
        return { role, permission, allowed };
    }), [draft]);
    useEffect(() => {
        if (!changes.length) return;
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [changes.length]);

    if (!isAdmin) return <Navigate to="/settings" replace />;

    const saved = (role: Grantee, perm: PermissionKey) => roleAllows(settings, role, perm);
    const value = (role: Grantee, perm: PermissionKey) => draft[cellKey(role, perm)] ?? saved(role, perm);
    const isDefault = (c: CatalogueEntry, role: Grantee) => value(role, c.key) === c.default_roles.includes(role);
    const toggle = (role: Grantee, perm: PermissionKey) => {
        const k = cellKey(role, perm);
        const next = !value(role, perm);
        setDraft(d => {
            const copy = { ...d };
            if (next === saved(role, perm)) delete copy[k]; else copy[k] = next;
            return copy;
        });
    };

    const labelOf = (perm: PermissionKey) => settings.catalogue.find(c => c.key === perm)?.label.toLowerCase() ?? perm;
    const sentence = (c: PermissionChange) => `${GRANTEE_LABEL[c.role]}${c.role === 'employee' ? '' : 's'} ${c.allowed ? 'can now' : 'can no longer'} ${labelOf(c.permission)}`;
    const customised = settings.overrides.length;

    const onSave = () => save.mutate(changes, {
        onSuccess: () => { setDraft({}); toast.success(changes.length === 1 ? 'Permission saved' : `${changes.length} permissions saved`); },
        onError: (e: Error) => toast.error(`Couldn’t save: ${e.message}`),
    });
    const onReset = () => reset.mutate(undefined, {
        onSuccess: () => { setDraft({}); setConfirmReset(false); toast.success('Permissions are back to the defaults'); },
        onError: (e: Error) => toast.error(`Couldn’t reset: ${e.message}`),
    });

    return (
        <div className={cn(PAGE_WIDTH, 'space-y-6 pb-16 animate-fade-in')}>
            <PageHeader
                icon={ShieldCheck}
                title="Roles and permissions"
                subtitle="Choose what each role, and the people running a project, can do. Changes apply to everyone in your organisation as soon as you save."
                actions={customised > 0 && (
                    <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setConfirmReset(true)}>
                        <RotateCcw className="h-4 w-4" aria-hidden /> Reset to defaults
                    </Button>
                )}
            />

            {isError && (
                <p role="alert" className="rounded-[10px] border border-line bg-paper px-4 py-3 text-sm text-ink dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-200">
                    The permission settings couldn’t be loaded, so the defaults are shown and saving is off. The database may not have this feature yet.
                </p>
            )}

            <p className="text-[13px] text-ink-muted dark:text-slate-400">
                {customised === 0
                    ? 'Using the defaults.'
                    : `${customised} ${customised === 1 ? 'setting differs' : 'settings differ'} from the defaults.`}
                {data?.updated && ` Last changed ${formatRelativeTime(data.updated.at)}${data.updated.by ? ` by ${data.updated.by}` : ''}.`}
                {' '}Every change is in the <Link to="/audit" className="font-semibold text-ink underline underline-offset-2 dark:text-slate-200">audit trail</Link>.
            </p>

            {isLoading ? (
                <div className="space-y-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-40 rounded-[14px]" />)}</div>
            ) : (
                <Panel icon={ShieldCheck} title="Who can do what" note="A tick means allowed">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[880px] border-collapse text-left">
                            <caption className="sr-only">Permissions by role. Admins can always do everything.</caption>
                            <thead>
                                <tr className="border-b border-line dark:border-slate-800">
                                    <th scope="col" className="sticky left-0 z-10 bg-surface px-5 py-3 text-[12px] font-semibold text-ink-muted dark:bg-slate-900 dark:text-slate-400">Permission</th>
                                    <th scope="col" className="w-[92px] px-2 py-3 text-center align-bottom">
                                        <span className="block text-[12px] font-semibold text-ink dark:text-slate-200">Admin</span>
                                        <span className="block text-[11px] font-normal text-ink-muted dark:text-slate-500">Always</span>
                                    </th>
                                    {GRANTEES.map((g, i) => (
                                        <th key={g} scope="col" className={cn('w-[104px] px-2 py-3 text-center align-bottom', i === 4 && 'border-l border-line dark:border-slate-800')}>
                                            <span className="block text-[12px] font-semibold text-ink dark:text-slate-200">{GRANTEE_LABEL[g]}</span>
                                            <span className="block text-[11px] font-normal text-ink-muted dark:text-slate-500">{GRANTEE_HINT[g]}</span>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {areas.map(([area, perms]) => (
                                    <Fragment key={area}>
                                        <tr className="bg-paper/60 dark:bg-slate-800/40">
                                            <th scope="colgroup" colSpan={GRANTEES.length + 2}
                                                className="sticky left-0 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted dark:text-slate-400">
                                                {area}
                                            </th>
                                        </tr>
                                        {perms.map(c => (
                                            <tr key={c.key} className="border-b border-line last:border-0 dark:border-slate-800">
                                                <th scope="row" className="sticky left-0 z-10 max-w-[340px] bg-surface px-5 py-3 align-top font-normal dark:bg-slate-900">
                                                    <span className="block text-[14px] font-semibold text-ink dark:text-slate-100">{c.label}</span>
                                                    {c.description && <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted dark:text-slate-400">{c.description}</span>}
                                                </th>
                                                <td className="px-2 py-3 text-center align-middle">
                                                    <span title="Admins can always do everything" className="inline-flex text-ink-muted dark:text-slate-500">
                                                        <Lock className="h-4 w-4" aria-hidden /><span className="sr-only">Always allowed</span>
                                                    </span>
                                                </td>
                                                {GRANTEES.map((g, i) => {
                                                    const applies = c.applies_to.includes(g);
                                                    const pending = cellKey(g, c.key) in draft;
                                                    return (
                                                        <td key={g} className={cn('px-2 py-3 text-center align-middle', i === 4 && 'border-l border-line dark:border-slate-800')}>
                                                            {applies ? (
                                                                <PermissionCell
                                                                    checked={value(g, c.key)}
                                                                    pending={pending}
                                                                    custom={!isDefault(c, g)}
                                                                    label={`${GRANTEE_LABEL[g]}: ${c.label}`}
                                                                    disabled={isError || save.isPending}
                                                                    onToggle={() => toggle(g, c.key)}
                                                                />
                                                            ) : (
                                                                <span title="Doesn’t apply to this role" className="text-[13px] text-ink-muted/60 dark:text-slate-600">
                                                                    –<span className="sr-only">Doesn’t apply</span>
                                                                </span>
                                                            )}
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        ))}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p className="flex items-center gap-2 border-t border-line px-5 py-3 text-[12px] text-ink-muted dark:border-slate-800 dark:text-slate-400">
                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-ink-muted dark:bg-slate-400" aria-hidden />
                        Differs from the default
                    </p>
                </Panel>
            )}

            <Panel icon={Info} title="How these work" bodyClassName="grid gap-4 p-5 text-[13px] leading-relaxed text-ink-muted dark:text-slate-400 md:grid-cols-3">
                <div>
                    <p className="font-semibold text-ink dark:text-slate-200">Roles and project people add up</p>
                    <p className="mt-1">Someone can do a thing if their role allows it, or if they own or are on the team of that project and Project owner or Team member allows it. Untick both to stop it.</p>
                </div>
                <div>
                    <p className="font-semibold text-ink dark:text-slate-200">What each role sees doesn’t change here</p>
                    <p className="mt-1">Admins, executives and PAs see every company, and project leads see their own. Staff see only the projects they’re on and the tasks assigned to them, plus every task on projects they own. A role’s permissions apply to what it can see.</p>
                </div>
                <div>
                    <p className="font-semibold text-ink dark:text-slate-200">Enforced everywhere</p>
                    <p className="mt-1">These settings are checked by the database, not only by the screens, so they also hold for imports, the WhatsApp updates and anything else that changes data. Admins can always do everything.</p>
                </div>
            </Panel>

            {changes.length > 0 && (
                <div role="region" aria-label="Unsaved changes"
                    className="sticky bottom-4 z-30 rounded-[14px] border border-line bg-surface/95 px-5 py-3 shadow-lg backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 text-[13px]">
                            <p className="font-semibold text-ink dark:text-slate-100">{changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}</p>
                            <ul className="mt-0.5 max-h-20 overflow-y-auto text-ink-muted dark:text-slate-400">
                                {changes.map(c => <li key={cellKey(c.role, c.permission)} className="truncate">{sentence(c)}</li>)}
                            </ul>
                        </div>
                        <div className="flex shrink-0 gap-2">
                            <Button variant="ghost" size="sm" onClick={() => setDraft({})} disabled={save.isPending}>Discard</Button>
                            <Button size="sm" onClick={onSave} disabled={save.isPending} className="gap-1.5">
                                {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                                Save changes
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            <DialogShell open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset to the defaults?"
                description={`This undoes ${customised} ${customised === 1 ? 'change' : 'changes'} and puts every permission back as Commit ships it. It applies to everyone straight away.`}>
                <div className="flex justify-end gap-2 pt-2">
                    <Button variant="ghost" onClick={() => setConfirmReset(false)} disabled={reset.isPending}>Cancel</Button>
                    <Button onClick={onReset} disabled={reset.isPending} className="gap-1.5">
                        {reset.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Reset
                    </Button>
                </div>
            </DialogShell>
        </div>
    );
}

function PermissionCell({ checked, pending, custom, label, disabled, onToggle }: {
    checked: boolean; pending: boolean; custom: boolean; label: string; disabled: boolean; onToggle: () => void;
}) {
    return (
        <label className={cn(
            'relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors',
            pending ? 'bg-paper ring-1 ring-ink/30 dark:bg-slate-800 dark:ring-slate-400/40' : 'hover:bg-paper dark:hover:bg-slate-800',
            disabled && 'cursor-not-allowed opacity-60',
        )}>
            <input type="checkbox" checked={checked} onChange={onToggle} disabled={disabled} aria-label={label}
                className="h-[18px] w-[18px] cursor-pointer accent-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink dark:accent-slate-100" />
            {custom && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-ink-muted dark:bg-slate-400" aria-hidden />}
            {custom && <span className="sr-only"> (differs from the default)</span>}
        </label>
    );
}
