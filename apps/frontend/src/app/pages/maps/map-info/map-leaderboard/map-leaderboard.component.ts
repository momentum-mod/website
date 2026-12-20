import {
  Component,
  computed,
  DestroyRef,
  OnChanges,
  inject,
  input,
  signal
} from '@angular/core';
import {
  Gamemode,
  GamemodeDefaultUIStyle,
  GamemodeInfo,
  getRankGroupEnds,
  LeaderboardRun,
  LeaderboardType,
  MapLeaderboardGetQuery,
  MapStatus,
  MapTag,
  mapTagEnglishName,
  MMap,
  PagedResponse,
  RANK_GROUP_COUNT,
  RANK_GROUP_TOP_RANKS,
  Style,
  styleEnglishName,
  TrackStats,
  TrackType,
  UserMapPlayStats
} from '@momentum/constants';
import { mapHttpError } from '../../../../util/rxjs/map-http-error';
import { catchError, Observable, of, Subject, switchMap, tap } from 'rxjs';
import { MessageService } from '@openng/optimus-ui/api';
import { SelectModule } from '@openng/optimus-ui/select';
import { PaginatorModule, PaginatorState } from '@openng/optimus-ui/paginator';
import {
  AngleDoubleLeftIcon,
  AngleDoubleRightIcon
} from '@openng/optimus-ui/icons';
import { DialogService } from '@openng/optimus-ui/dynamicdialog';
import {
  GroupedMapLeaderboard,
  GroupedMapLeaderboards,
  findMainGamemodeIndex,
  groupMapLeaderboards
} from '../../../../util';
import { map } from 'rxjs/operators';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { HiddenLeaderboardsInfoComponent } from '../../../../components/tooltips/hidden-leaderboards-info.component';
import { UnrankedLeaderboardsInfoComponent } from '../../../../components/tooltips/unranked-leaderboards-info.component';
import { SpinnerDirective } from '../../../../directives/spinner.directive';
import { UserComponent } from '../../../../components/user/user.component';
import { LeaderboardsService } from '../../../../services/data/leaderboards.service';
import { TooltipDirective } from '../../../../directives/tooltip.directive';
import { IconComponent } from '../../../../icons';
import {
  DatePipe,
  DecimalPipe,
  NgClass,
  NgStyle,
  PercentPipe
} from '@angular/common';
import { RangePipe } from '../../../../pipes/range.pipe';
import { Select } from '@openng/optimus-ui/select';
import { FormsModule } from '@angular/forms';
import { TimingPipe } from '../../../../pipes/timing.pipe';
import { TimeAgoPipe } from '../../../../pipes/time-ago.pipe';
import { NumberWithCommasPipe } from '../../../../pipes/number-with-commas.pipe';
import { PlaytimePipe } from '../../../../pipes/playtime.pipe';
import { ThousandsSuffixPipe } from '../../../../pipes/thousands-suffix.pipe';
import { PluralPipe } from '../../../../pipes/plural.pipe';
import { HttpErrorResponse } from '@angular/common/http';
import { LocalUserService } from '../../../../services/data/local-user.service';
import { AdminService } from '../../../../services/data/admin.service';
import {
  ConfirmWithReasonDialogComponent,
  ConfirmWithReasonDialogResult
} from '../../../../components/dialogs/confirm-with-reason-dialog.component';

enum LeaderboardFilterType {
  TOP10 = 1,
  FRIENDS = 2
}

interface GroupBoundary {
  label: string;
  /** First rank of the section. */
  rank: number;
}

export interface ActiveTrack {
  type: TrackType;
  num: number;
}

@Component({
  selector: 'm-map-leaderboard',
  templateUrl: 'map-leaderboard.component.html',
  imports: [
    SelectModule,
    PaginatorModule,
    AngleDoubleLeftIcon,
    AngleDoubleRightIcon,
    SpinnerDirective,
    UserComponent,
    HiddenLeaderboardsInfoComponent,
    UnrankedLeaderboardsInfoComponent,
    TooltipDirective,
    IconComponent,
    NgClass,
    NgStyle,
    RangePipe,
    Select,
    FormsModule,
    TimingPipe,
    TimeAgoPipe,
    NumberWithCommasPipe,
    PlaytimePipe,
    ThousandsSuffixPipe,
    PluralPipe,
    DecimalPipe,
    PercentPipe,
    DatePipe
  ]
})
export class MapLeaderboardComponent implements OnChanges {
  private readonly leaderboardService = inject(LeaderboardsService);
  private readonly messageService = inject(MessageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly adminService = inject(AdminService);
  private readonly localUserService = inject(LocalUserService);
  private readonly dialogService = inject(DialogService);

  protected readonly localUser = toSignal(this.localUserService.user);

  protected readonly MapStatus = MapStatus;
  protected readonly LeaderboardType = LeaderboardType;
  protected readonly TrackType = TrackType;
  protected readonly GamemodeInfo = GamemodeInfo;
  protected readonly floor = Math.floor;
  protected readonly LeaderboardFilterTypeDropdown = [
    { label: 'Top', type: LeaderboardFilterType.TOP10 },
    { label: 'Friends', type: LeaderboardFilterType.FRIENDS }
  ];
  protected readonly mapTagEnglishName = mapTagEnglishName;
  protected readonly styleEnglishName = styleEnglishName;

  readonly map = input<MMap>();
  protected readonly leaderboards = signal<GroupedMapLeaderboards>([]);
  protected readonly activeMode = signal<GroupedMapLeaderboard | null>(null);
  protected readonly activeModeIndex = signal<number | null>(null);
  protected readonly activeTrack = signal<ActiveTrack>({
    type: TrackType.MAIN,
    num: 0
  });
  protected readonly activeStyle = signal<Style>(Style.NORMAL);
  // This is going to get *heavily* refactored in the future when we add
  // support for scrolling, jump-tos, and filtering. For now it's just in sync
  // with the game version. We'll do fancier stuff at 0.11.0.
  protected readonly activeType = signal<LeaderboardFilterType | null>(null);
  protected readonly activeTags = signal<MapTag[] | null>(null);

  protected readonly runs = signal<LeaderboardRun[]>([]);
  protected readonly totalCount = signal(0);
  protected readonly skip = signal(0);
  protected readonly take = 10;

  /** Set by "Jump to me" so the next load scrolls to the user's row. */
  private scrollToSelfAfterLoad = false;

  /** Whether the current leaderboard awards rank points. */
  protected readonly hasPoints = computed(() =>
    this.runs().some((run) => run.points != null)
  );

  /**
   * Whether the paginator's double arrows jump between rank group boundaries
   * rather than to the first/last page. Not with the friends filter, whose
   * total count is only the friends rather than the whole board.
   */
  protected readonly jumpsByGroup = computed(
    () => this.activeType() !== LeaderboardFilterType.FRIENDS
  );

  /**
   * Where each section of the board starts: the top 10, each rank group, and
   * the runs past the last group. Only sections that start on different
   * pages, and that exist on this board.
   */
  private readonly groupBoundaries = computed((): GroupBoundary[] => {
    const totalCount = this.totalCount();
    const boundaries: GroupBoundary[] = [{ label: 'Top 10', rank: 1 }];
    const ends = getRankGroupEnds(totalCount);
    for (let group = 1; group <= RANK_GROUP_COUNT; group++) {
      boundaries.push({
        label: `Group ${group}`,
        rank: group === 1 ? RANK_GROUP_TOP_RANKS + 1 : ends[group - 2] + 1
      });
    }
    boundaries.push({
      label: `ranks past Group ${RANK_GROUP_COUNT}`,
      rank: ends.at(-1) + 1
    });

    return boundaries.filter(
      ({ rank }, i) =>
        rank <= totalCount &&
        (i === 0 || this.pageOf(rank) !== this.pageOf(boundaries[i - 1].rank))
    );
  });

  /**
   * The next boundary on a later page. Past the last boundary, the last run
   * on the board, so the end is still reachable.
   */
  protected readonly nextGroupBoundary = computed((): GroupBoundary | null => {
    const totalCount = this.totalCount();
    const page = this.pageOf(this.skip() + 1);
    const next = this.groupBoundaries().find(
      ({ rank }) => this.pageOf(rank) > page
    );
    if (next) return next;
    if (this.pageOf(totalCount) > page)
      return { label: 'last place', rank: totalCount };
    return null;
  });

  /**
   * The nearest boundary on an earlier page: the start of the current section,
   * or of the previous one if already on the current section's first page.
   */
  protected readonly previousGroupBoundary = computed(
    (): GroupBoundary | null => {
      const page = this.pageOf(this.skip() + 1);
      return (
        this.groupBoundaries().findLast(
          ({ rank }) => this.pageOf(rank) < page
        ) ?? null
      );
    }
  );

  protected readonly pageReport = computed(
    () => `${this.pageOf(this.skip() + 1)} of ${this.pageOf(this.totalCount())}`
  );

  protected readonly load = new Subject<void>();
  protected readonly loading = signal(false);

  protected readonly showHiddenLeaderboards = signal(false);

  /** Play stats for every track on the map, per gamemode. Fetched on demand. */
  private readonly trackStats = signal(new Map<Gamemode, TrackStats[]>());
  protected readonly loadTrackStats = new Subject<Gamemode>();

  /** Play stats of the selected track, if anyone has played it. */
  protected readonly activeTrackStats = computed(() => {
    const { type, num } = this.activeTrack();
    return this.trackStats()
      .get(this.activeMode()?.gamemode)
      ?.find(
        ({ trackType, trackNum }) => trackType === type && trackNum === num
      );
  });

  // Stage restarts don't end a main run, so main attempts only count full
  // restarts and say little about a staged map's difficulty
  protected readonly hideAttempts = computed(
    () =>
      this.activeTrack().type === TrackType.MAIN &&
      this.activeMode()?.stages > 0
  );

  /** The logged in user's own play stats on the map. */
  protected readonly myStats = signal<UserMapPlayStats | undefined>(undefined);
  protected readonly showMyStats = signal(false);

  /** The logged in user's stats on the selected track, if they've played it. */
  protected readonly myTrackStats = computed(() => {
    const gamemode = this.activeMode()?.gamemode;
    const { type, num } = this.activeTrack();
    return this.myStats()?.tracks.find(
      (track) =>
        track.gamemode === gamemode &&
        track.trackType === type &&
        track.trackNum === num
    );
  });

  updateTags() {
    const activeTrack = this.activeTrack();
    const activeMode = this.activeMode();
    this.activeTags.set(
      (activeTrack.type === TrackType.BONUS
        ? activeMode.bonuses?.find(({ num }) => num === activeTrack.num)?.tags
        : activeMode.tags) ?? []
    );
  }

  selectMode(modeIndex: number) {
    const mode = this.leaderboards()[modeIndex];
    this.activeModeIndex.set(modeIndex);
    this.activeMode.set(mode);
    this.activeStyle.set(this.groupStyle(mode));

    this.updateTags();
    this.reload();
    this.loadTrackStats.next(mode.gamemode);
  }

  selectTrack(type: TrackType, num: number) {
    this.activeTrack.set({ type, num });
    this.updateTags();
    this.reload();
  }

  selectStyle(style: Style) {
    this.activeStyle.set(style);
    this.reload();
  }

  /** Load the first page. */
  reload() {
    this.skip.set(0);
    this.load.next();
  }

  /**
   * Go to the page of the full leaderboard containing the user's run, then
   * scroll to it.
   */
  protected jumpToSelf(): void {
    const userID = this.localUser()?.id;
    if (!userID) return;

    this.leaderboardService
      .getRun(this.map().id, {
        gamemode: this.activeMode().gamemode,
        trackType: this.activeTrack().type,
        trackNum: this.activeTrack().num,
        style: this.activeStyle(),
        userID
      })
      .subscribe({
        next: ({ rank }) => {
          this.activeType.set(LeaderboardFilterType.TOP10);
          this.skip.set(Math.floor((rank - 1) / this.take) * this.take);
          this.scrollToSelfAfterLoad = true;
          this.load.next();
        },
        error: (httpError: HttpErrorResponse) =>
          this.messageService.add(
            httpError.status === 404
              ? {
                  severity: 'info',
                  summary: "You don't have a run on this leaderboard"
                }
              : {
                  severity: 'error',
                  summary: 'Error finding your run',
                  detail: httpError.error?.message
                }
          )
      });
  }

  protected isLocalUser(run: LeaderboardRun): boolean {
    return this.localUser()?.id === run.userID;
  }

  protected onPageChange(event: PaginatorState): void {
    if (event.first === this.skip()) return;
    this.skip.set(event.first);
    this.load.next();
  }

  protected jumpToRank(rank: number): void {
    this.onPageChange({ first: (this.pageOf(rank) - 1) * this.take });
  }

  /** 1-based page containing a rank. */
  private pageOf(rank: number): number {
    return Math.max(1, Math.ceil(rank / this.take));
  }

  constructor() {
    this.load
      .pipe(
        map(() =>
          JSON.stringify([
            this.activeMode(),
            this.activeTrack(),
            this.activeType(),
            this.activeStyle(),
            this.skip()
          ])
        ),
        tap(() => this.loading.set(true)),
        switchMap(() => this.fetchRuns()),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (response) => {
          this.runs.set(response.data);
          this.totalCount.set(response.totalCount);
          this.loading.set(false);

          if (this.scrollToSelfAfterLoad) {
            this.scrollToSelfAfterLoad = false;
            // Wait a tick for the rows to render.
            setTimeout(() =>
              document
                .getElementById('leaderboard-run-self')
                ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            );
          }
        },
        error: (httpError: HttpErrorResponse) => {
          this.messageService.add({
            severity: 'error',
            detail: httpError.error.message,
            summary: 'Error fetching runs'
          });
          this.loading.set(false);
        }
      });

    // Not worth an error toast, the leaderboard still works without them
    this.loadTrackStats
      .pipe(
        switchMap((gamemode) =>
          this.trackStats().has(gamemode)
            ? of(null)
            : this.leaderboardService
                .getTrackStats(this.map().id, { gamemode })
                .pipe(
                  tap((stats) =>
                    this.trackStats.update((all) =>
                      new Map(all).set(gamemode, stats)
                    )
                  ),
                  catchError(() => of(null))
                )
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe();
  }

  ngOnChanges(): void {
    const mapValue = this.map();
    if (!mapValue) return;

    const leaderboards = groupMapLeaderboards(mapValue.leaderboards).sort(
      (a, b) => a.gamemodeName.localeCompare(b.gamemodeName)
    );
    leaderboards.forEach((lb) => lb.bonuses?.sort((a, b) => a.num - b.num));
    const activeModeIndex = findMainGamemodeIndex(leaderboards, mapValue.name);
    const activeMode = leaderboards[activeModeIndex];
    this.leaderboards.set(leaderboards);
    this.activeModeIndex.set(activeModeIndex);
    this.activeMode.set(activeMode);
    this.activeType.set(LeaderboardFilterType.TOP10);
    this.activeTrack.set({ type: TrackType.MAIN, num: 1 });
    this.activeStyle.set(this.groupStyle(activeMode));
    this.activeTags.set(activeMode.tags ?? []);

    this.trackStats.set(new Map());
    this.reload();
    this.loadTrackStats.next(activeMode.gamemode);

    this.myStats.set(undefined);
    if (this.localUserService.isLoggedIn) {
      this.localUserService
        .getMapPlayStats(mapValue.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: (stats) => this.myStats.set(stats) });
    }
  }

  private groupStyle(group: GroupedMapLeaderboard): Style {
    return (
      group.style ?? GamemodeDefaultUIStyle.get(group.gamemode) ?? Style.NORMAL
    );
  }

  fetchRuns(): Observable<PagedResponse<LeaderboardRun>> {
    const { gamemode } = this.activeMode();
    const activeTrack = this.activeTrack();
    const query: MapLeaderboardGetQuery = {
      gamemode,
      take: this.take,
      skip: this.skip(),
      trackType: activeTrack.type,
      trackNum: activeTrack.num,
      style: this.activeStyle()
    };

    if (this.activeType() === LeaderboardFilterType.FRIENDS)
      query.filter = 'friends';

    return this.leaderboardService
      .getRuns(this.map().id, query)
      .pipe(mapHttpError(410, { data: [], totalCount: 0, returnCount: 0 }));
  }

  hasHiddenLeaderboards() {
    return this.leaderboards().some(
      ({ type }) => type === LeaderboardType.HIDDEN
    );
  }

  get isModOrAdmin() {
    return this.localUserService.isMod || this.localUserService.isAdmin;
  }

  deleteRun(run: LeaderboardRun) {
    this.dialogService
      .open(ConfirmWithReasonDialogComponent, {
        header: 'Delete run',
        data: {
          message: `Are you sure you want to permanently delete this run by ${run.user.alias}?`,
          proceedMessage: 'Delete run',
          abortMessage: 'Cancel'
        }
      })
      .onClose.subscribe(
        ({ confirmed, reason }: ConfirmWithReasonDialogResult) => {
          if (!confirmed) return;

          this.adminService.deleteRun(run, reason).subscribe({
            next: () => {
              this.messageService.add({
                severity: 'success',
                detail: 'Run deleted',
                summary: 'Success'
              });
              this.load.next();
            },
            error: (httpError: HttpErrorResponse) => {
              this.messageService.add({
                severity: 'error',
                detail: httpError.error.message,
                summary: 'Error deleting run'
              });
            }
          });
        }
      );
  }
}
