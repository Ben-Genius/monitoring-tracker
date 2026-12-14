import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { AlertTriangle, UserPlus, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog-shell';
import { MultiSelect } from '@/components/ui/multi-select';
import { cn } from '@/lib/utils';
import { roleLabel } from '@/lib/roles';
import type { User } from '@/features/users/hooks/useUsers';
import type { Project } from '../hooks/useProjects';
import { useAddProjectMembers, useChangeProjectOwner, useOpenTasksFor, useProjectCandidates, useRemoveProjectMember } from '../hooks/useProjectTeam';

/**
 * Who runs a project: one owner, accountable for it, and the team working on
 * it with them. Shown on the project's overview.
 */

const card = 'rounded-[14px] border border-line bg-surface dark:border-slate-800 dark:bg-slate-900';
const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-progress';
const initials = (name: string) => name.split(/\s+/).map(n => n[0]).join('').slice(0, 2).toUpperCase();

function Person({ name, sub, left }: { name: string; sub: string; left?: boolean }) {
    return (
        <span className="flex min-w-0 items-center gap-2.5">
            <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                left ? 'border border-dashed border-line-strong text-ink-muted dark:border-slate-600' : 'bg-paper text-ink dark:bg-slate-800 dark:text-slate-200')} aria-hidden>
                {initials(name)}
            </span>
            <span className="min-w-0">
                <span className={cn('block truncate text-[14px] font-medium', left ? 'text-ink-muted line-through decoration-1 dark:text-slate-400' : 'text-ink dark:text-slate-100')}>{name}</span>
                <span className={cn('block truncate text-[12.5px]', left ? 'font-medium text-blocked dark:text-red-300' : 'text-ink-muted dark:text-slate-400')}>
                    {left ? 'Has left · no longer signs in' : sub}
                </span>
            </span>
        </span>
    );
}

export function TeamCard({ project, canManageTeam, canChangeOwner, onChangeOwner, alsoOnTasks }: {
    project: Project; canManageTeam: boolean; canChangeOwner: boolean; onChangeOwner: () => void; alsoOnTasks: string[];
}) {
    const add = useAddProjectMembers(project.id);
    const remove = useRemoveProjectMember(project.id);
    const candidates = useProjectCandidates(canManageTeam ? project.company_id : undefined);
    const [adding, setAdding] = useState(false);
    const [picked, setPicked] = useState<string[]>([]);

    const members = (project.members ?? []).filter(m => m.user)
        .sort((a, b) => Number(!!a.user!.deactivated_at) - Number(!!b.user!.deactivated_at) || a.user!.name.localeCompare(b.user!.name));
    const onTeam = new Set([project.engineer_id, ...members.map(m => m.user_id)]);
    const addable = candidates.filter(c => !onTeam.has(c.id));
    const teamNames = new Set([project.owner?.name, ...members.map(m => m.user?.name)]);
    const others = alsoOnTasks.filter(n => !teamNames.has(n));
    const ownerLeft = !!project.owner?.deactivated_at;

    const save = () => add.mutate(picked, {
        onSuccess: () => { toast.success(picked.length === 1 ? 'Added to the team' : `${picked.length} people added`); setPicked([]); setAdding(false); },
        onError: e => toast.error(e.message),
    });
    const drop = (id: string, name: string) => remove.mutate(id, {
        onSuccess: () => toast.success(`${name} removed from the team. Their tasks stay with them.`),
        onError: e => toast.error(e.message),
    });

    return (
        <section aria-labelledby="team-heading" className={cn(card, 'p-5')}>
            <div className="flex items-center justify-between gap-3">
                <h2 id="team-heading" className="flex items-center gap-2 text-[15px] font-semibold text-ink dark:text-slate-100">
                    <Users className="h-4 w-4 text-ink-muted" aria-hidden /> Team
                </h2>
                {canManageTeam && !adding && addable.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => setAdding(true)} className="gap-1.5">
                        <UserPlus className="h-4 w-4" aria-hidden /> Add people
                    </Button>
                )}
            </div>

            <ul className="mt-3 divide-y divide-line dark:divide-slate-800">
                <li className="flex items-center justify-between gap-3 py-2.5">
                    {project.owner
                        ? <Person name={project.owner.name} sub="Owner · runs it day to day" left={ownerLeft} />
                        : <span className="text-[13.5px] text-ink-muted dark:text-slate-400">No owner yet</span>}
                    {canChangeOwner && (
                        <button type="button" onClick={onChangeOwner} className={cn('shrink-0 rounded-[6px] px-2 py-1 text-[12.5px] font-medium text-ink underline-offset-2 hover:underline dark:text-slate-100', focusRing)}>
                            {project.owner ? 'Change owner' : 'Assign owner'}
                        </button>
                    )}
                </li>
                {members.map(m => (
                    <li key={m.user_id} className="flex items-center justify-between gap-3 py-2.5">
                        <Person name={m.user!.name} sub={`Team · ${roleLabel(m.user!.role)}`} left={!!m.user!.deactivated_at} />
                        {canManageTeam && (
                            <button type="button" onClick={() => drop(m.user_id, m.user!.name)} disabled={remove.isPending} aria-label={`Remove ${m.user!.name} from the team`}
                                className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-ink-muted hover:bg-paper hover:text-ink disabled:opacity-60 dark:hover:bg-slate-800', focusRing)}>
                                <X className="h-4 w-4" aria-hidden />
                            </button>
                        )}
                    </li>
                ))}
            </ul>

            {members.length === 0 && (
                <p className="mt-1 text-[12.5px] text-ink-muted dark:text-slate-400">
                    {canManageTeam ? 'Add people when the project needs more than one person.' : 'Only the owner is on this project.'}
                </p>
            )}

            {adding && (
                <div className="mt-3 space-y-2 rounded-[10px] border border-line p-3 dark:border-slate-800">
                    <label htmlFor="team-add" className="block text-[13px] font-semibold text-ink dark:text-slate-100">Add to the team</label>
                    <MultiSelect id="team-add" options={addable.map(c => ({ value: c.id, label: `${c.name} · ${roleLabel(c.role)}` }))}
                        selected={picked} onChange={setPicked} placeholder="Type a name" />
                    <p className="text-[12px] text-ink-muted dark:text-slate-400">They’re told, and can record costs and ask for close-out. Only the owner and leads change the project itself.</p>
                    <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setPicked([]); }}>Cancel</Button>
                        <Button size="sm" onClick={save} disabled={!picked.length || add.isPending} className="bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900">
                            {add.isPending ? 'Adding…' : picked.length > 1 ? `Add ${picked.length} people` : 'Add'}
                        </Button>
                    </div>
                </div>
            )}

            {others.length > 0 && (
                <p className="mt-3 border-t border-line pt-3 text-[12.5px] text-ink-muted dark:border-slate-800 dark:text-slate-400" title={others.join(', ')}>
                    Also working on its tasks: {others.slice(0, 3).join(', ')}{others.length > 3 ? ` and ${others.length - 3} more` : ''}
                </p>
            )}
        </section>
    );
}

/**
 * Handing a project to someone else. Says who will be told, and offers the
 * two things that usually go with a hand-over: moving the previous owner's
 * open tasks, and keeping them on the team.
 */
export function ChangeOwnerDialog({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
    const change = useChangeProjectOwner(project.id);
    const candidates = useProjectCandidates(open ? project.company_id : undefined);
    const prev = project.owner ?? null;
    const prevLeft = !!prev?.deactivated_at;
    const { data: prevOpen = 0 } = useOpenTasksFor(project.id, open ? prev?.id : null);
    const [ownerId, setOwnerId] = useState('');
    const [moveTasks, setMoveTasks] = useState(true);
    const [keepPrev, setKeepPrev] = useState(false);

    useEffect(() => { if (open) { setOwnerId(''); setMoveTasks(true); setKeepPrev(false); } }, [open]);

    const memberIds = new Set((project.members ?? []).map(m => m.user_id));
    const choices = candidates.filter(c => c.id !== prev?.id);
    const team = choices.filter(c => memberIds.has(c.id));
    const rest = choices.filter(c => !memberIds.has(c.id));
    const next: User | undefined = choices.find(c => c.id === ownerId);
    const clearing = ownerId === '__none__';
    const ready = !!next || (clearing && !!prev);
    const firstName = (n?: string) => n?.split(' ')[0] ?? '';

    const submit = async () => {
        try {
            const moved = await change.mutateAsync({ ownerId: next?.id ?? null, moveTasks: !!next && !!prev && moveTasks && prevOpen > 0, keepPrevious: !!prev && !prevLeft && keepPrev });
            toast.success(next
                ? `${next.name} now owns this project${moved ? `, with ${moved} open ${moved === 1 ? 'task' : 'tasks'}` : ''}.`
                : 'The project has no owner now.');
            onClose();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'The owner couldn’t be changed.');
        }
    };

    return (
        <DialogShell open={open} onClose={onClose} title={prev ? 'Change project owner' : 'Assign project owner'} className="max-w-lg"
            description="The owner runs the project day to day. Project leads still oversee it.">
            <div className="space-y-5 p-6">
                {prev && (
                    <p className="text-[13.5px] text-ink dark:text-slate-200">
                        Owner now: <span className="font-semibold">{prev.name}</span>
                        {prevLeft && <span className="ml-1.5 font-medium text-blocked dark:text-red-300">(has left)</span>}
                    </p>
                )}

                <div className="space-y-1.5">
                    <label htmlFor="new-owner" className="block text-sm font-semibold text-ink dark:text-slate-100">New owner</label>
                    <select id="new-owner" value={ownerId} onChange={e => setOwnerId(e.target.value)} autoFocus
                        className="h-11 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
                        <option value="" disabled>Choose a person</option>
                        {team.length > 0 && (
                            <optgroup label="On the team">
                                {team.map(c => <option key={c.id} value={c.id}>{c.name} · {roleLabel(c.role)}</option>)}
                            </optgroup>
                        )}
                        <optgroup label={team.length ? 'Everyone else' : 'People'}>
                            {rest.map(c => <option key={c.id} value={c.id}>{c.name} · {roleLabel(c.role)}</option>)}
                        </optgroup>
                        {prev && <option value="__none__">No owner for now</option>}
                    </select>
                </div>

                {next && prev && (
                    <fieldset className="space-y-2.5">
                        <legend className="sr-only">With the hand-over</legend>
                        {prevOpen > 0 && (
                            <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px] text-ink dark:text-slate-200">
                                <input type="checkbox" checked={moveTasks} onChange={e => setMoveTasks(e.target.checked)} className="mt-0.5 h-4 w-4" />
                                <span>
                                    Move {firstName(prev.name)}’s {prevOpen} open {prevOpen === 1 ? 'task' : 'tasks'} on this project to {firstName(next.name)}
                                    <span className="block text-[12.5px] text-ink-muted dark:text-slate-400">Finished tasks keep who did them. {firstName(next.name)} is told about each task.</span>
                                </span>
                            </label>
                        )}
                        {!prevLeft && (
                            <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px] text-ink dark:text-slate-200">
                                <input type="checkbox" checked={keepPrev} onChange={e => setKeepPrev(e.target.checked)} className="mt-0.5 h-4 w-4" />
                                <span>
                                    Keep {firstName(prev.name)} on the team
                                    <span className="block text-[12.5px] text-ink-muted dark:text-slate-400">They can still record costs and work on tasks.</span>
                                </span>
                            </label>
                        )}
                    </fieldset>
                )}

                {prevLeft && prevOpen > 0 && !next && (
                    <p className="flex items-start gap-2 text-[13px] text-blocked dark:text-red-300">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        {prev!.name} has left and still has {prevOpen} open {prevOpen === 1 ? 'task' : 'tasks'} here. Choose a new owner to move them.
                    </p>
                )}

                {ready && (
                    <p className="text-[12.5px] text-ink-muted dark:text-slate-400">
                        {[next && `${next.name} is told`, prev && !prevLeft && `${prev.name} is told`].filter(Boolean).join(' and ')}
                        {next || (prev && !prevLeft) ? '. ' : ''}The change is recorded in the project’s activity.
                    </p>
                )}

                <div className="flex justify-end gap-2 border-t border-line pt-5 dark:border-slate-800">
                    <Button variant="outline" onClick={onClose}>Cancel</Button>
                    <Button onClick={submit} disabled={!ready || change.isPending} className="bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900">
                        {change.isPending ? 'Saving…' : clearing ? 'Remove owner' : prev ? 'Hand over' : 'Assign'}
                    </Button>
                </div>
            </div>
        </DialogShell>
    );
}
