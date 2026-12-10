import { useState } from 'react';
import { Building2, Palette, Plus } from 'lucide-react';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { ADD_COMPANY_INPUT_ID } from './addCompanyField';
import { toast } from 'react-hot-toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useCompanies } from '@/features/projects/hooks/useProjects';
import { CompanyMark } from '@/components/ui/company-mark';
import CompanyBrandEditor, { type BrandableCompany } from './CompanyBrandEditor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * The organisation's companies, for admins. Most organisations are one
 * business; a group adds its other businesses here (add_company in
 * supabase/migrations/20261126190000_add_company.sql). With a second company,
 * the company switcher and pickers appear across the app.
 */

export default function CompaniesSetting() {
    const { data: companies = [] } = useCompanies();
    const { user } = useAuth();
    const qc = useQueryClient();
    const inputId = ADD_COMPANY_INPUT_ID;
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<string | null>(null);

    const add = useMutation({
        mutationFn: async (companyName: string) => {
            const { error } = await supabase.rpc('add_company', { p_name: companyName });
            if (error) throw new Error(error.message);
        },
        onSuccess: (_d, companyName) => {
            setName('');
            setError(null);
            qc.invalidateQueries({ queryKey: ['companies'] });
            toast.success(`${companyName} added. Switch between companies from the top bar.`);
        },
        onError: (e: Error) => {
            const m = e.message.replace(/^./, c => c.toUpperCase());
            setError(/already have a company/i.test(m) ? `${m}.` : `Couldn’t add the company. ${m}`);
        },
    });

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) { setError('Enter the company’s name.'); return; }
        add.mutate(trimmed);
    };

    return (
        <Card className="overflow-hidden rounded-[14px] border border-line bg-surface shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <CardHeader className="border-b border-line px-6 py-4 dark:border-slate-800">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                        <div className="shrink-0 rounded-lg bg-slate-100 p-2 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            <Building2 className="h-4 w-4" aria-hidden />
                        </div>
                        <div className="min-w-0">
                            <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">Companies</CardTitle>
                            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">The businesses in your organisation. Each keeps its own projects and people, and can have its own logo and colour.</p>
                        </div>
                    </div>
                    <span className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-600 dark:border-slate-700 dark:text-slate-300">
                        {companies.length} {companies.length === 1 ? 'company' : 'companies'}
                    </span>
                </div>
            </CardHeader>
            <CardContent className="p-0">
                <ul className="divide-y divide-line dark:divide-slate-800">
                    {(companies as BrandableCompany[]).map(c => {
                        const open = editing === c.id;
                        return (
                            <li key={c.id}>
                                <div className="flex items-center gap-3 px-6 py-3.5">
                                    <CompanyMark name={c.name} logoPath={c.logo_path} size="md" />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{c.name}</p>
                                        {c.id === user?.company_id && <p className="text-xs text-slate-500 dark:text-slate-400">Your company</p>}
                                    </div>
                                    <Button type="button" variant={open ? 'ghost' : 'outline'} size="sm" className="shrink-0 gap-1.5"
                                        aria-expanded={open} onClick={() => setEditing(open ? null : c.id)}>
                                        <Palette className="h-4 w-4" aria-hidden />
                                        {open ? 'Close' : 'Edit branding'}
                                    </Button>
                                </div>
                                {open && <CompanyBrandEditor company={c} onDone={() => setEditing(null)} />}
                            </li>
                        );
                    })}
                </ul>

                <form onSubmit={submit} className="space-y-2 border-t border-line bg-paper/60 px-6 py-5 dark:border-slate-800 dark:bg-slate-800/30" noValidate>
                    <label htmlFor={inputId} className="block text-sm font-semibold text-slate-900 dark:text-slate-100">Add a company</label>
                    <p id={`${inputId}-hint`} className="text-[13px] text-slate-500 dark:text-slate-400">
                        {companies.length <= 1
                            ? 'Run more than one business? Add each one here. A company switcher then appears in the top bar.'
                            : 'Switch between companies from the top bar.'}
                    </p>
                    <div className="flex gap-2 pt-1">
                        <Input
                            id={inputId}
                            value={name}
                            onChange={e => { setName(e.target.value); setError(null); }}
                            placeholder="Company name, e.g. Northside Logistics"
                            maxLength={120}
                            autoComplete="off"
                            aria-describedby={`${inputId}-hint${error ? ` ${inputId}-error` : ''}`}
                            aria-invalid={!!error || undefined}
                        />
                        <Button type="submit" disabled={add.isPending} className="shrink-0 gap-1.5">
                            <Plus className="h-4 w-4" aria-hidden />
                            {add.isPending ? 'Adding…' : 'Add company'}
                        </Button>
                    </div>
                    {error && <p id={`${inputId}-error`} role="alert" className="text-sm font-medium text-blocked dark:text-red-300">{error}</p>}
                </form>
            </CardContent>
        </Card>
    );
}
