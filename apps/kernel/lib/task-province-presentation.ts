import type { TaskProvince } from '@/lib/types';

const TASK_PROVINCE_PRESENTATION: Record<TaskProvince, { label: string; className: string }> = {
  faith: { label: 'faith', className: 'bg-emerald-500/10 text-emerald-400' },
  personal: { label: 'personal', className: 'bg-blue-500/10 text-blue-400' },
  work: { label: 'work', className: 'bg-amber-500/10 text-amber-400' },
  roadmap: { label: 'roadmap', className: 'bg-purple-500/10 text-purple-400' },
  wealth: { label: 'wealth', className: 'bg-yellow-500/10 text-yellow-400' },
  relationships: { label: 'relationships', className: 'bg-pink-500/10 text-pink-400' },
  sk: { label: 'Learning', className: 'bg-brand-500/10 text-brand-400' },
};

export function getTaskProvincePresentation(province: TaskProvince) {
  return TASK_PROVINCE_PRESENTATION[province];
}
