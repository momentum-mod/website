import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  untracked
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, of, startWith, switchMap } from 'rxjs';
import {
  Gamemode,
  GamemodeInfo,
  LeaderboardType,
  UserCompletion
} from '@momentum/constants';
import { IconComponent } from '../../../icons';
import { SpinnerComponent } from '../../../components/spinner/spinner.component';
import { UsersService } from '../../../services/data/users.service';
import { GroupedUserCompletions, groupUserCompletions } from '../../../util';

@Component({
  selector: 'm-profile-completions',
  templateUrl: './profile-completions.component.html',
  imports: [NgTemplateOutlet, IconComponent, SpinnerComponent]
})
export class ProfileCompletionsComponent {
  private readonly usersService = inject(UsersService);

  readonly userID = input.required<number>();

  protected readonly GamemodeInfo = GamemodeInfo;
  protected readonly LeaderboardType = LeaderboardType;

  protected readonly completions = toSignal<UserCompletion[] | 'error'>(
    toObservable(this.userID).pipe(
      switchMap((userID) =>
        this.usersService.getCompletions(userID).pipe(
          catchError(() => of('error' as const)),
          startWith(undefined)
        )
      )
    )
  );

  protected readonly type = signal(LeaderboardType.RANKED);

  private readonly ranked = computed(() => this.group(LeaderboardType.RANKED));
  private readonly unranked = computed(() =>
    this.group(LeaderboardType.UNRANKED)
  );
  private readonly gamemodes = computed(() =>
    this.type() === LeaderboardType.RANKED ? this.ranked() : this.unranked()
  );

  // Always ordered by ranked completion, so switching type doesn't reorder.
  protected readonly started = computed(() => {
    const rankedCompletion = new Map(
      this.ranked().map(({ gamemode, main }) => [
        gamemode,
        main.total > 0 ? main.completed / main.total : 0
      ])
    );
    return this.gamemodes()
      .filter((gamemode) => this.isStarted(gamemode))
      .sort(
        (a, b) =>
          (rankedCompletion.get(b.gamemode) ?? 0) -
          (rankedCompletion.get(a.gamemode) ?? 0)
      );
  });

  protected readonly notStartedNames = computed(() =>
    this.gamemodes()
      .filter((gamemode) => !this.isStarted(gamemode))
      .map(({ gamemode }) => GamemodeInfo.get(gamemode).name)
      .join(', ')
  );

  protected readonly openGamemode = linkedSignal<
    UserCompletion[] | 'error',
    Gamemode | undefined
  >({
    source: this.completions,
    computation: () => untracked(this.started)[0]?.gamemode
  });

  protected toggle(gamemode: Gamemode) {
    this.openGamemode.update((open) =>
      open === gamemode ? undefined : gamemode
    );
  }

  private group(type: LeaderboardType): GroupedUserCompletions[] {
    const completions = this.completions();
    return Array.isArray(completions)
      ? groupUserCompletions(completions, type)
      : [];
  }

  private isStarted({ main, stages, bonuses }: GroupedUserCompletions) {
    return main.completed + stages.completed + bonuses.completed > 0;
  }
}
