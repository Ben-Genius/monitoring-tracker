import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn, DEFAULT_BRAND_COLOR, getCompanyTheme } from '@/lib/utils';

/**
 * The page anatomy Analytics set: a wide centred page, a header with an icon
 * tile, title, scope chip and one control, a row of KPI cards, then panels
 * with a header bar. Shared so My work, Workload and later pages match it.
 *
 * Colour stays for meaning: icon chips are neutral, and a KPI marked
 * `attention` gets a red icon chip. Cards never get coloured edges or
 * coloured top borders.
 */

type Icon = LucideIcon;

export const PAGE_WIDTH = 'mx-auto w-full max-w-[1440px]';

export function PageHeader({ icon: I, title, scope, subtitle, actions }: {
    icon: Icon; title: ReactNode; scope?: string | null; subtitle?: ReactNode; actions?: ReactNode;
}) {
    const color = scope ? getCompanyTheme(scope).primary || DEFAULT_BRAND_COLOR : DEFAULT_BRAND_COLOR;
    return (
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex min-w-0 items-center gap-3">
                <div className="shrink-0 rounded-xl bg-brand/10 p-2.5 text-brand"><I className="h-6 w-6" aria-hidden /></div>
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-2xl font-bold tracking-tight text-ink dark:text-slate-50 sm:text-3xl">{title}</h1>
                        {scope && (
                            <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                                style={{ color, borderColor: `${color}40`, backgroundColor: `${color}10` }}>{scope}</span>
                        )}
                    </div>
                    {subtitle && <p className="mt-0.5 text-sm text-ink-muted dark:text-slate-400">{subtitle}</p>}
                </div>
            </div>
            {actions && <div className="flex shrink-0 items-center gap-2 self-start sm:self-auto">{actions}</div>}
        </header>
    );
}

export function Kpi({ label, icon: I, value, caption, attention, children }: {
    label: string; icon: Icon; value: ReactNode; caption?: ReactNode; attention?: boolean; children?: ReactNode;
}) {
    return (
        <div className={cn(
            'min-w-0 overflow-hidden rounded-[14px] border border-line bg-surface p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900',
        )}>
            <dt className="flex items-center justify-between gap-2 text-[13px] font-medium text-ink-muted dark:text-slate-400">
                <span className="truncate">{label}</span>
                <span className={cn('shrink-0 rounded-lg p-1.5', attention ? 'bg-red-50 text-blocked dark:bg-red-500/10 dark:text-red-300' : 'bg-paper text-ink-muted dark:bg-slate-800 dark:text-slate-300')}>
                    <I className="h-4 w-4" aria-hidden />
                </span>
            </dt>
            <dd className="mt-2 text-[28px] font-bold leading-none tracking-tight tabular-nums text-ink dark:text-slate-50">{value}</dd>
            {caption && <dd className="mt-1.5 truncate text-[12px] font-medium text-ink-muted dark:text-slate-400">{caption}</dd>}
            {children}
        </div>
    );
}

export function KpiRow({ children, className }: { children: ReactNode; className?: string }) {
    return <dl className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>{children}</dl>;
}

export function Panel({ icon: I, title, note, action, children, className, bodyClassName, id }: {
    icon: Icon; title: ReactNode; note?: ReactNode; action?: ReactNode;
    children: ReactNode; className?: string; bodyClassName?: string; id?: string;
}) {
    const headingId = id ? `${id}-h` : undefined;
    return (
        <section aria-labelledby={headingId} className={cn(
            'min-w-0 overflow-hidden rounded-[14px] border border-line bg-surface shadow-sm dark:border-slate-800 dark:bg-slate-900',
            className,
        )}>
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5 dark:border-slate-800">
                <div className="flex min-w-0 items-center gap-2">
                    <I className="h-4 w-4 shrink-0 text-ink-muted dark:text-slate-400" aria-hidden />
                    <h2 id={headingId} className="truncate text-base font-bold text-ink dark:text-slate-100">{title}</h2>
                </div>
                {action ?? (note && <span className="shrink-0 text-xs font-medium text-ink-muted dark:text-slate-400">{note}</span>)}
            </div>
            <div className={bodyClassName}>{children}</div>
        </section>
    );
}
