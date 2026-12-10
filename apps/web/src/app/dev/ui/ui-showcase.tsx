'use client';

import { DIARY_TEMPLATE_DEFAULTS, type DiaryTheme } from '@lifebook/shared';
import { AlertTriangleIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { PAPER_COLORS, PAPER_FONTS, type PaperFont } from '@/components/paper/paper-fonts';
import { Paper } from '@/components/paper/paper';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { AppShell } from '@/modules/shell/app-shell';
import { cn } from '@/lib/class-names';

const SAMPLE_DIARIES = (['personal', 'gym', 'startup', 'travel'] as const).map((template, i) => ({
  id: `00000000-0000-4000-8000-00000000000${String(i)}`,
  name: `${template.charAt(0).toUpperCase()}${template.slice(1)}`,
  icon: DIARY_TEMPLATE_DEFAULTS[template].icon,
  color: DIARY_TEMPLATE_DEFAULTS[template].color,
  archived: false,
}));

function Components() {
  return (
    <div className="grid gap-6">
      <section className="grid gap-3" aria-labelledby="buttons">
        <h3 id="buttons" className="font-semibold">
          Buttons
        </h3>
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Delete</Button>
          <Button size="icon" aria-label="Add">
            <PlusIcon />
          </Button>
          <Button disabled>Disabled</Button>
        </div>
      </section>

      <section className="grid max-w-sm gap-3" aria-labelledby="forms">
        <h3 id="forms" className="font-semibold">
          Form fields
        </h3>
        <FormField label="Email" hint="We never share it.">
          <Input type="email" placeholder="you@example.com" />
        </FormField>
        <FormField label="Password" error="At least 10 characters">
          <Input type="password" defaultValue="short" />
        </FormField>
      </section>

      <section className="grid gap-3" aria-labelledby="feedback">
        <h3 id="feedback" className="font-semibold">
          Feedback
        </h3>
        <Alert variant="warning">
          <AlertTriangleIcon aria-hidden />
          <span>This entry was edited on another device.</span>
        </Alert>
        <div className="flex gap-2">
          <Badge>Ready</Badge>
          <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-200">Processing</Badge>
        </div>
        <Skeleton className="h-4 w-48" />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Card</CardTitle>
          <CardDescription>Surfaces for grouped content.</CardDescription>
        </CardHeader>
        <CardContent>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Open dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>New diary</DialogTitle>
                <DialogDescription>Dialogs trap focus and close with Escape.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button>Create</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </div>
  );
}

function PaperGallery() {
  const [font, setFont] = useState<PaperFont>('caveat');
  return (
    <section className="grid gap-3" aria-labelledby="paper">
      <h3 id="paper" className="font-semibold">
        Paper
      </h3>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Font">
        {(Object.keys(PAPER_FONTS) as PaperFont[]).map((key) => (
          <Button
            key={key}
            size="sm"
            variant={font === key ? 'default' : 'outline'}
            aria-pressed={font === key}
            onClick={() => {
              setFont(key);
            }}
          >
            {PAPER_FONTS[key].label}
          </Button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['lined', 'dotted', 'blank'] as const).flatMap((lines, i) => {
          const theme: DiaryTheme = { lines, font, paper: PAPER_COLORS[i % PAPER_COLORS.length] };
          return (
            <Paper key={lines} theme={theme} className="min-h-48">
              <p className="font-semibold">
                {lines} · {theme.paper}
              </p>
              <p>Ran 5 km before work. The air smelled like rain and the city was still asleep.</p>
            </Paper>
          );
        })}
      </div>
    </section>
  );
}

function ThemePanel({ dark }: { dark: boolean }) {
  return (
    <div className={cn(dark && 'dark')}>
      <div className="bg-background text-foreground grid gap-6 rounded-xl border p-6">
        <h2 className="text-lg font-semibold">{dark ? 'Dark' : 'Light'} theme</h2>
        <Components />
        <PaperGallery />
      </div>
    </div>
  );
}

export function UiShowcase() {
  return (
    <AppShell diaries={SAMPLE_DIARIES} activeDiaryId={SAMPLE_DIARIES[0]?.id}>
      <div className="mx-auto grid max-w-6xl gap-6">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">Design system</h1>
          <p className="text-muted-foreground">
            Tokens, components and paper themes in both modes.
          </p>
        </header>
        <div className="grid gap-6 xl:grid-cols-2">
          <ThemePanel dark={false} />
          <ThemePanel dark />
        </div>
      </div>
    </AppShell>
  );
}
