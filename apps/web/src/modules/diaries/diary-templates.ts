import type { DiaryTemplate } from '@lifebook/shared';

/** How each template is presented when creating a diary (DIA-2). */
export const TEMPLATE_INFO: Record<DiaryTemplate, { label: string; description: string }> = {
  personal: { label: 'Personal', description: 'Everyday life, thoughts and feelings' },
  startup: { label: 'Startup', description: 'Building something: decisions, wins, lessons' },
  gym: { label: 'Gym', description: 'Workouts, progress and how you felt' },
  learning: { label: 'Learning', description: 'What you studied and what clicked' },
  travel: { label: 'Travel', description: 'Places, people and moments on the road' },
  career: { label: 'Career', description: 'Work, growth and goals' },
  relationship: { label: 'Relationship', description: 'Shared moments and reflections' },
  project: { label: 'Project', description: 'Progress log for one project' },
  custom: { label: 'Blank', description: 'Start from scratch' },
};

export const COLOR_SWATCHES = [
  '#c2410c',
  '#d97706',
  '#16a34a',
  '#0891b2',
  '#4f46e5',
  '#7c3aed',
  '#db2777',
  '#475569',
  '#57534e',
] as const;
