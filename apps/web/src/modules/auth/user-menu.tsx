'use client';

import { LaptopIcon, LogOutIcon, SettingsIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { MeResponse } from '@lifebook/shared';
import { useSession } from './use-session';

export function UserMenu({ user }: { user: MeResponse }) {
  const { logout } = useSession();
  const router = useRouter();
  const guest = user.demoExpiresAt !== null;
  const initial = user.displayName.trim().charAt(0).toUpperCase() || '?';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Account menu" className="rounded-full">
          <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-full text-sm font-semibold">
            {initial}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <span className="text-foreground block truncate text-sm font-medium">
            {user.displayName}
          </span>
          <span className="block truncate">{guest ? 'Demo, no account' : user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {guest ? (
          // Signing out would lock the guest out of the demo, so Settings offers to end it.
          <DropdownMenuItem asChild>
            <Link href="/settings">
              <SettingsIcon aria-hidden />
              Settings
            </Link>
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem asChild>
              <Link href="/settings/devices">
                <LaptopIcon aria-hidden />
                Devices
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={async () => {
                await logout();
                router.replace('/login');
              }}
            >
              <LogOutIcon aria-hidden />
              Sign out
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
