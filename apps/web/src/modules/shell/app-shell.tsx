'use client';

import { MenuIcon, MessageCircleQuestionIcon, SearchIcon } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { SidebarNav, type SidebarNavProps } from './sidebar-nav';
import { ThemeToggle } from './theme-toggle';

interface AppShellProps extends Omit<SidebarNavProps, 'onNavigate'> {
  /** Profile menu, top right. */
  userMenu?: ReactNode;
  children: ReactNode;
}

/** App chrome: diaries sidebar (a drawer on small screens), top bar, main content. */
export function AppShell({ userMenu, children, ...nav }: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="flex min-h-dvh">
      <aside className="bg-sidebar sticky top-0 hidden h-dvh w-64 shrink-0 border-r md:block">
        <SidebarNav {...nav} />
      </aside>

      <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/40 md:hidden" />
          <DialogPrimitive.Content className="bg-sidebar fixed inset-y-0 left-0 z-50 w-72 border-r shadow-xl md:hidden">
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <SidebarNav
              {...nav}
              onNavigate={() => {
                setDrawerOpen(false);
              }}
            />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background/80 sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-3 backdrop-blur md:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Open navigation"
            onClick={() => {
              setDrawerOpen(true);
            }}
          >
            <MenuIcon />
          </Button>
          {/* Search and Ask arrive in milestone 3 (phases 1.11, 1.12, 2.6). */}
          <Button
            variant="outline"
            className="text-muted-foreground w-full max-w-sm justify-start font-normal"
            disabled
            title="Search arrives in a later release"
          >
            <SearchIcon aria-hidden />
            Search your diaries
          </Button>
          <Button variant="ghost" disabled title="Ask arrives in a later release">
            <MessageCircleQuestionIcon aria-hidden />
            <span className="hidden sm:inline">Ask</span>
          </Button>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            {userMenu}
          </div>
        </header>
        <main id="main" className="flex-1 px-4 py-6 md:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
