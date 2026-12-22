'use client';

import type { ExportResponse } from '@lifebook/shared';
import { DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { downloadExport, useExports, useRequestExport } from './settings-queries';
import { APP_TIMEZONE } from '../pages/local-dates';

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: APP_TIMEZONE,
});

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusText(item: ExportResponse): string {
  switch (item.status) {
    case 'pending':
      return 'Being prepared… You can leave this page; it will be here when it’s ready.';
    case 'ready':
      return `Ready · ${formatSize(item.sizeBytes ?? 0)} · available until ${dateTime.format(new Date(item.expiresAt ?? ''))}`;
    case 'failed':
      return 'This export couldn’t be prepared. Try again.';
    case 'expired':
      return 'This export has expired. Ask for a new one.';
  }
}

/** PRIV-2: everything in the account as a ZIP, kept for 24 hours. */
export function ExportSection() {
  const exports = useExports();
  const request = useRequestExport();
  const [downloading, setDownloading] = useState(false);
  const latest = exports.data?.items[0];

  const download = async (id: string) => {
    setDownloading(true);
    try {
      await downloadExport(id);
    } catch {
      toast.error('Couldn’t start the download. Try again.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">
        A ZIP with every diary: your entries as data and as one readable page per day, transcripts,
        summaries and the recordings themselves. Entries of locked diaries stay encrypted with their
        passphrase.
      </p>
      {exports.isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        latest && (
          <p role="status" className="text-sm">
            {statusText(latest)}
          </p>
        )
      )}
      <div className="flex flex-wrap gap-2">
        {latest?.status === 'ready' && (
          <Button disabled={downloading} onClick={() => void download(latest.id)}>
            <DownloadIcon /> Download export
          </Button>
        )}
        <Button
          variant={latest?.status === 'ready' ? 'outline' : 'default'}
          disabled={request.isPending || latest?.status === 'pending'}
          onClick={() => {
            request.mutate(undefined, {
              onError: () => {
                toast.error('Couldn’t start the export. Try again.');
              },
            });
          }}
        >
          {latest ? 'Prepare a new export' : 'Export my data'}
        </Button>
      </div>
    </div>
  );
}
