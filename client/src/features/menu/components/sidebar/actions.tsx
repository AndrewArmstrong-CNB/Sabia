import {
  ChevronsUpDownIcon,
  CogIcon,
  FlagIcon,
  InfoIcon,
  ListMusicIcon,
  MicVocalIcon,
  MonitorPlayIcon,
  PartyPopperIcon,
  TrophyIcon,
  UserIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { useDialog } from '@/features/menu/hooks/use-dialog';
import { useNavInput } from '@/features/menu/hooks/use-nav-input';
import { useMenuFocus } from '@/features/menu/providers/menu-focus-context';
import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { openScreenWindow } from '@/features/screen/screen-mode';
import { useSongFlags } from '@/features/song-flags/use-song-flags';
import { t } from '@/i18n';
import { Avatar, AvatarFallback } from '@/shared/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/shared/components/ui/sidebar';
import { useIsMobile } from '@/shared/hooks/use-is-mobile';
import { useLatestRef } from '@/shared/hooks/use-latest-ref';

type ActionsProps = {
  registerCallback: (callback: (() => void) | null) => void;
  focusedSidebarIndex: number;
};

const profileInitials = (profile: string | null | undefined): string =>
  typeof profile === 'string' && profile !== '' ? profile.slice(0, 2).toLocaleUpperCase() : 'NP';

const profileDialog = (profile: string | null | undefined): 'select-profile' | 'create-profile' =>
  typeof profile === 'string' && profile !== '' ? 'select-profile' : 'create-profile';

const menuPlacement = (mobile: boolean): { side: 'top' | 'right'; align: 'start' | 'end' } =>
  mobile ? { side: 'top', align: 'start' } : { side: 'right', align: 'end' };

type AdminItemsProps = {
  openFlags: number;
  setMode: ReturnType<typeof useDialog>['setMode'];
};

const AdminItems = ({ openFlags, setMode }: AdminItemsProps) => (
  <>
    <DropdownMenuItem onClick={() => setMode('playlists')}>
      <ListMusicIcon />
      {t('playlists.title')}
    </DropdownMenuItem>
    <DropdownMenuItem onClick={() => setMode('flagged-songs')}>
      <FlagIcon />
      {t('songFlags.flaggedTitle')}
      {openFlags > 0 && <span className="ml-auto text-xs text-muted-foreground">{openFlags}</span>}
    </DropdownMenuItem>
  </>
);

export const Actions = ({ registerCallback, focusedSidebarIndex }: ActionsProps) => {
  const { setMode } = useDialog();
  const { setOpen } = useSidebar();
  const navigate = useNavigate();
  const profile = useCurrentProfile();
  const { focus, actionsRef } = useMenuFocus();
  const { data: flagData } = useSongFlags();
  const openFlags = flagData?.flags.filter((flag) => flag.status === 'open').length ?? 0;

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const isMobile = useIsMobile();
  const dropdownOpenRef = useLatestRef(dropdownOpen);

  useEffect(() => {
    const actions = actionsRef.current;

    registerCallback(() => {
      setDropdownOpen(true);

      setTimeout(() => {
        const firstItem = document.querySelector('[role="menu"] [role="menuitem"]');

        if (firstItem instanceof HTMLElement) {
          firstItem.focus();
        }
      }, 50);
    });

    actions.onSidebarBack = () => {
      if (dropdownOpenRef.current) {
        setDropdownOpen(false);

        return true;
      }
      return false;
    };

    actions.isSidebarBusy = () => dropdownOpenRef.current;

    return () => {
      registerCallback(null);

      actions.onSidebarBack = null;
      actions.isSidebarBusy = null;
    };
  }, [actionsRef, dropdownOpenRef, registerCallback]);

  useNavInput(
    useCallback(
      (action) => {
        if (!dropdownOpenRef.current) {
          return;
        }

        const focused = document.activeElement;

        if (action.up || action.down) {
          const key = action.up ? 'ArrowUp' : 'ArrowDown';

          if (focused) {
            focused.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
          }
        }

        if (action.confirm) {
          if (focused instanceof HTMLElement) {
            focused.click();
          }
        }
      },
      [dropdownOpenRef],
    ),
  );

  const isSidebarActive = focus.active && focus.panel === 'sidebar';
  const placement = menuPlacement(isMobile);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              tabIndex={-1}
              size="lg"
              data-sidebar-nav-index={focusedSidebarIndex}
              className={`data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground hover:ring-primary ${
                isSidebarActive && focus.sidebarIndex === focusedSidebarIndex
                  ? 'ring-2 ring-primary bg-sidebar-accent'
                  : ''
              }`}
            >
              <Avatar>
                <AvatarFallback>{profileInitials(profile)}</AvatarFallback>
              </Avatar>
              <span className="truncate font-medium">
                {profile ?? t('menu.sidebar.noSelectedProfile')}
              </span>
              <ChevronsUpDownIcon className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={placement.side}
            align={placement.align}
            collisionPadding={8}
            className="min-w-56"
          >
            <DropdownMenuLabel>{t('settings.tabs.general')}</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => {
                  setMode(profileDialog(profile));
                }}
              >
                <UserIcon />
                {t('menu.sidebar.actions.profile')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setMode('leaderboards')}>
                <TrophyIcon />
                {t('menu.sidebar.actions.leaderboards')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setDropdownOpen(false);
                  if (isMobile) {
                    setOpen(false);
                  }
                  void navigate('/settings');
                }}
              >
                <CogIcon />
                {t('common.settings')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setDropdownOpen(false);
                  if (isMobile) {
                    setOpen(false);
                  }
                  void navigate('/quiz');
                }}
              >
                <PartyPopperIcon />
                {t('quiz.title')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={openScreenWindow}>
                <MonitorPlayIcon />
                {t('screen.open')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setMode('song-requests')}>
                <MicVocalIcon />
                {t('requests.title')}
              </DropdownMenuItem>
              {flagData?.admin === true && <AdminItems openFlags={openFlags} setMode={setMode} />}
              <DropdownMenuItem onClick={() => setMode('about')}>
                <InfoIcon />
                {t('menu.sidebar.actions.about')}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
};
