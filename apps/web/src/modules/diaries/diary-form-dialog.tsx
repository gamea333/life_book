'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  DIARY_TEMPLATE_DEFAULTS,
  DIARY_TEMPLATES,
  diaryTemplateSchema,
  type DiaryResponse,
  type DiaryTemplate,
} from '@lifebook/shared';
import { useEffect, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Paper } from '@/components/paper/paper';
import { PAPER_COLORS, PAPER_FONTS, type PaperFont } from '@/components/paper/paper-fonts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/class-names';
import { COLOR_SWATCHES, TEMPLATE_INFO } from './diary-templates';
import { useCreateDiary, useUpdateDiary } from './diary-queries';

const LINES = ['lined', 'dotted', 'blank'] as const;

const formSchema = z.object({
  name: z.string().trim().min(1, 'Give your diary a name').max(80),
  template: diaryTemplateSchema,
  icon: z.string().trim().max(32),
  color: z.string(),
  paper: z.enum(PAPER_COLORS),
  lines: z.enum(LINES),
  font: z.string(),
  aiEnabled: z.boolean(),
});
type FormValues = z.infer<typeof formSchema>;

function defaultsFor(template: DiaryTemplate): Omit<FormValues, 'name' | 'template' | 'aiEnabled'> {
  const t = DIARY_TEMPLATE_DEFAULTS[template];
  return {
    icon: t.icon,
    color: t.color,
    paper: (t.theme.paper ?? 'cream') as FormValues['paper'],
    lines: t.theme.lines ?? 'lined',
    font: t.theme.font ?? 'inter',
  };
}

function valuesFrom(diary: DiaryResponse | undefined): FormValues {
  if (!diary)
    return { name: '', template: 'personal', aiEnabled: true, ...defaultsFor('personal') };
  const paper = PAPER_COLORS.find((p) => p === diary.theme.paper) ?? 'cream';
  return {
    name: diary.name,
    template: diary.template,
    icon: diary.icon ?? '',
    color: diary.color ?? COLOR_SWATCHES[0],
    paper,
    lines: diary.theme.lines ?? 'lined',
    font: diary.theme.font ?? 'inter',
    aiEnabled: diary.aiEnabled,
  };
}

function ChoiceGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

const choiceClass =
  'has-checked:border-primary has-checked:ring-primary has-focus-visible:outline-2 has-focus-visible:outline-ring cursor-pointer rounded-md border has-checked:ring-1';

interface DiaryFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this diary; omit to create one. */
  diary?: DiaryResponse;
}

export function DiaryFormDialog({ open, onOpenChange, diary }: DiaryFormDialogProps) {
  const create = useCreateDiary();
  const update = useUpdateDiary();
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: valuesFrom(diary),
  });
  const { errors } = form.formState;
  const watched = useWatch({ control: form.control });

  useEffect(() => {
    if (open) form.reset(valuesFrom(diary));
  }, [open, diary, form]);

  const pickTemplate = (template: DiaryTemplate) => {
    form.setValue('template', template);
    // Creating: a template sets the look. Editing keeps the diary's current look.
    if (!diary) {
      for (const [key, value] of Object.entries(defaultsFor(template))) {
        form.setValue(key as keyof FormValues, value);
      }
    }
  };

  const onSubmit = form.handleSubmit((values) => {
    const fields = {
      name: values.name,
      template: values.template,
      icon: values.icon || null,
      color: values.color,
      theme: { paper: values.paper, lines: values.lines, font: values.font },
      aiEnabled: values.aiEnabled,
    };
    if (diary) {
      update.mutate({ id: diary.id, body: { version: diary.version, ...fields } });
    } else {
      create.mutate({ id: crypto.randomUUID(), body: fields });
    }
    onOpenChange(false);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{diary ? 'Edit diary' : 'New diary'}</DialogTitle>
          <DialogDescription>
            {diary
              ? 'Change how this diary looks and works.'
              : 'Pick a starting point; you can change everything later.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="grid gap-5" noValidate>
          <ChoiceGroup legend="Template">
            <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3">
              {DIARY_TEMPLATES.map((template) => (
                <label key={template} className={cn(choiceClass, 'flex gap-2 p-2.5 text-left')}>
                  <input
                    type="radio"
                    className="sr-only"
                    checked={watched.template === template}
                    onChange={() => {
                      pickTemplate(template);
                    }}
                    name="template"
                  />
                  <span aria-hidden className="text-lg">
                    {DIARY_TEMPLATE_DEFAULTS[template].icon}
                  </span>
                  <span className="grid">
                    <span className="text-sm font-medium">{TEMPLATE_INFO[template].label}</span>
                    <span className="text-muted-foreground text-xs">
                      {TEMPLATE_INFO[template].description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </ChoiceGroup>

          <div className="grid gap-4 sm:grid-cols-[1fr_6rem]">
            <FormField label="Name" error={errors.name?.message}>
              <Input
                autoComplete="off"
                placeholder="e.g. Morning pages"
                {...form.register('name')}
              />
            </FormField>
            <FormField label="Icon" error={errors.icon?.message}>
              <Input className="text-center" {...form.register('icon')} />
            </FormField>
          </div>

          <ChoiceGroup legend="Colour">
            {COLOR_SWATCHES.map((color) => (
              <label key={color} className={cn(choiceClass, 'rounded-full p-0.5')}>
                <input type="radio" value={color} className="sr-only" {...form.register('color')} />
                <span className="block size-6 rounded-full" style={{ backgroundColor: color }} />
                <span className="sr-only">{color}</span>
              </label>
            ))}
          </ChoiceGroup>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="grid content-start gap-5">
              <ChoiceGroup legend="Paper">
                {PAPER_COLORS.map((paper) => (
                  <label key={paper} className={cn(choiceClass, 'px-3 py-1.5 text-sm capitalize')}>
                    <input
                      type="radio"
                      value={paper}
                      className="sr-only"
                      {...form.register('paper')}
                    />
                    {paper}
                  </label>
                ))}
              </ChoiceGroup>
              <ChoiceGroup legend="Ruling">
                {LINES.map((lines) => (
                  <label key={lines} className={cn(choiceClass, 'px-3 py-1.5 text-sm capitalize')}>
                    <input
                      type="radio"
                      value={lines}
                      className="sr-only"
                      {...form.register('lines')}
                    />
                    {lines}
                  </label>
                ))}
              </ChoiceGroup>
              <FormField label="Handwriting">
                <select
                  className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                  {...form.register('font')}
                >
                  {(Object.keys(PAPER_FONTS) as PaperFont[]).map((font) => (
                    <option key={font} value={font}>
                      {PAPER_FONTS[font].label}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
            <Paper
              aria-hidden
              theme={{ paper: watched.paper, lines: watched.lines, font: watched.font }}
              className="min-h-40 text-sm"
            >
              <p>{watched.name || 'Morning pages'}</p>
              <p>Today I finally…</p>
            </Paper>
          </div>

          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="accent-primary mt-0.5 size-4"
              {...form.register('aiEnabled')}
            />
            <span>
              <span className="font-medium">AI features</span>
              <span className="text-muted-foreground block">
                Summaries, insights and search for this diary. Turn off to keep it out of all AI
                processing.
              </span>
            </span>
          </label>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit">{diary ? 'Save' : 'Create diary'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
