import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  LeaderboardRun,
  LeaderboardStats,
  MapLeaderboardGetQuery,
  MapLeaderboardGetRunQuery,
  MapTrackStatsGetQuery,
  PagedResponse,
  TrackStats
} from '@momentum/constants';
import { HttpService } from './http.service';

@Injectable({ providedIn: 'root' })
export class LeaderboardsService {
  private http = inject(HttpService);

  getRuns(
    mapID: number,
    query: MapLeaderboardGetQuery
  ): Observable<PagedResponse<LeaderboardRun>> {
    return this.http.get<PagedResponse<LeaderboardRun>>(
      `maps/${mapID}/leaderboard`,
      { query }
    );
  }

  getRun(
    mapID: number,
    query: MapLeaderboardGetRunQuery
  ): Observable<LeaderboardRun> {
    return this.http.get<LeaderboardRun>(`maps/${mapID}/leaderboard/run`, {
      query
    });
  }

  getLeaderboardStats(mapID: number): Observable<LeaderboardStats[]> {
    return this.http.get<LeaderboardStats[]>(`maps/${mapID}/leaderboardStats`);
  }

  getTrackStats(
    mapID: number,
    query: MapTrackStatsGetQuery
  ): Observable<TrackStats[]> {
    return this.http.get<TrackStats[]>(`maps/${mapID}/playStats`, { query });
  }
}
