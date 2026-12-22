'use client';

import type { DeviceResponse } from '@lifebook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LaptopIcon, SmartphoneIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { APP_TIMEZONE } from '../pages/local-dates';

const devicesKey = ['devices'] as const;

function lastSeen(device: DeviceResponse): string {
  const at = device.lastSeenAt ?? device.createdAt;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: APP_TIMEZONE,
  }).format(new Date(at));
}

export function DevicesList() {
  const queryClient = useQueryClient();
  const { data, isPending, isError } = useQuery({
    queryKey: devicesKey,
    queryFn: async () => (await api.devices.list()).items,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.devices.revoke(id),
    onSuccess: () => {
      toast.success('Device signed out');
      return queryClient.invalidateQueries({ queryKey: devicesKey });
    },
    onError: () => toast.error('Could not sign out that device'),
  });

  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (isError) return <p role="alert">Could not load your devices.</p>;

  return (
    <Card className="divide-y">
      {data.map((device) => {
        const Icon = device.platform === 'web' ? LaptopIcon : SmartphoneIcon;
        return (
          <div key={device.id} className="flex items-center gap-3 p-4">
            <Icon className="text-muted-foreground size-5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-medium">
                <span className="truncate">{device.name}</span>
                {device.current && <Badge>This device</Badge>}
              </p>
              <p className="text-muted-foreground text-sm">Last active {lastSeen(device)}</p>
            </div>
            {!device.current && (
              <Button
                variant="outline"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => {
                  revoke.mutate(device.id);
                }}
              >
                Sign out
              </Button>
            )}
          </div>
        );
      })}
    </Card>
  );
}
