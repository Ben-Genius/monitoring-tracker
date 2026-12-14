import { supabase } from '@/lib/supabase';
import { useQuery } from '@tanstack/react-query';

export interface PerformancePerCompany {
    company: string;
    projects: number;
    revenue: number;
    profit: number;
}

export interface MonthlyTrend {
    month: string;
    tasks: number;
    revenue: number;
}

export interface Performer {
    name: string;
    tasksCompleted: number;
    onTimeRate: number;
}

export function useCompanyPerformance() {
    return useQuery({
        queryKey: ['company-performance'],
        queryFn: async () => {
            // Money comes from project_money (only projects whose money this person may see).
            const [{ data: companyRows, error: compError }, { data: money, error: moneyError }] = await Promise.all([
                supabase.from('companies').select('id, name'),
                supabase.from('project_money').select('company_id, contract_value, actual_cost'),
            ]);

            if (compError) throw compError;
            if (moneyError) throw moneyError;
            const companies = (companyRows ?? []).map(c => ({ name: c.name, projects: (money ?? []).filter(m => m.company_id === c.id) }));

            return companies.map((c: any) => {
                const projectsCount = c.projects?.length || 0;
                const revenue = c.projects?.reduce((acc: number, p: any) => acc + Number(p.contract_value), 0) || 0;
                const cost = c.projects?.reduce((acc: number, p: any) => acc + Number(p.actual_cost), 0) || 0;
                const profit = revenue - cost;

                return {
                    company: c.name,
                    projects: projectsCount,
                    revenue,
                    profit
                };
            }) as PerformancePerCompany[];
        },
    });
}

export function useMonthlyTrend() {
    return useQuery({
        queryKey: ['monthly-trend'],
        queryFn: async () => {
            // This would ideally be a SQL view or specialized RPC for better performance
            const { data: tasks, error } = await supabase
                .from('tasks')
                .select('created_at, stage, project_id')
                .is('archived_at', null)
                .eq('stage', 'completed');

            if (error) throw error;
            const { data: money } = await supabase.from('project_money').select('project_id, contract_value');
            const valueOf = new Map((money ?? []).map(m => [m.project_id, Number(m.contract_value) || 0]));

            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            const trend: Record<string, MonthlyTrend> = {};

            // Initialize last 6 months
            const now = new Date();
            for (let i = 5; i >= 0; i--) {
                const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
                const monthName = months[d.getMonth()];
                trend[monthName] = { month: monthName, tasks: 0, revenue: 0 };
            }

            tasks?.forEach((task: any) => {
                const d = new Date(task.created_at);
                const monthName = months[d.getMonth()];
                if (trend[monthName]) {
                    trend[monthName].tasks++;
                    trend[monthName].revenue += (valueOf.get(task.project_id) ?? 0) / 10; // Simulated revenue allocation
                }
            });

            return Object.values(trend);
        },
    });
}

export function useTopPerformers() {
    return useQuery({
        queryKey: ['top-performers'],
        queryFn: async () => {
            const { data: users, error } = await supabase
                .from('users')
                .select(`
                    name,
                    tasks!tasks_assignee_id_fkey(stage, completed_at, due_date)
                `);

            if (error) throw error;

            return users.map((u: any) => {
                const completedTasks = u.tasks?.filter((t: any) => t.stage === 'completed') || [];
                const tasksCompleted = completedTasks.length;

                let onTimeCount = 0;
                completedTasks.forEach((t: any) => {
                    if (t.completed_at && t.due_date) {
                        if (new Date(t.completed_at) <= new Date(t.due_date)) {
                            onTimeCount++;
                        }
                    }
                });

                const onTimeRate = tasksCompleted > 0 ? Math.round((onTimeCount / tasksCompleted) * 100) : 0;

                return {
                    name: u.name,
                    tasksCompleted,
                    onTimeRate
                };
            })
                .sort((a, b) => b.tasksCompleted - a.tasksCompleted)
                .slice(0, 5) as Performer[];
        },
    });
}
