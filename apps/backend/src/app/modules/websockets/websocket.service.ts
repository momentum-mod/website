import cluster from 'node:cluster';
import WebSocket from 'ws';
import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  ClusterMessage,
  ClusterMessageType,
  sendClusterMessage
} from '../../../clustered';
import type { AuthenticatedWebSocket } from './websocket.adapter';
import { WsResponseDto } from '../../dto';
import { instanceToPlain } from 'class-transformer';

type Client = AuthenticatedWebSocket;

const WS_BROADCAST_ALL_KEY = 'ws_broadcast_all';
const WS_BROADCAST_USERS_KEY = 'ws_broadcast_users';
const WS_USER_CONNECTED_KEY = 'ws_user_connected';

const REPLACED_CLOSE_CODE = 1008;
const REPLACED_CLOSE_REASON = 'Replaced by new connection';

interface BroadcastAllPayload {
  key: typeof WS_BROADCAST_ALL_KEY;
  message: string;
}

interface BroadcastUsersPayload {
  key: typeof WS_BROADCAST_USERS_KEY;
  userIDs: number[];
  message: string;
}

/** A user's new connection, which replaces their older ones on other workers. */
interface UserConnectedPayload {
  key: typeof WS_USER_CONNECTED_KEY;
  userID: number;
  connectionID: string;
  connectedAt: number;
}

type PubSubPayload =
  BroadcastAllPayload | BroadcastUsersPayload | UserConnectedPayload;

/**
 * Owns the set of active WebSocket connections for the current worker and
 * provides cluster-aware broadcasting.
 *
 * In a clustered deployment any given user's socket lives on exactly one
 * worker (see {@link addClient}), but the code wanting to message them could be
 * running on any worker.
 * Broadcasts are therefore published to the primary process, which fans them
 * out to every worker (see {@link sendClusterMessage}); each worker then
 * delivers to whichever of its own sockets match.
 */
@Injectable()
export class WebsocketService implements OnModuleInit {
  private readonly activeClients = new Map<number, Client>();

  onModuleInit() {
    // Receive pub/sub messages fanned out by the primary process. In a worker,
    // messages from the primary arrive on the process IPC channel.
    process.on('message', (message: ClusterMessage) => {
      if (message?.type === ClusterMessageType.PubSub) {
        this.deliver(message.payload as PubSubPayload);
      }
    });
  }

  /**
   * Register a user's new connection, closing the older of it and any other
   * they have open.
   *
   * The older one may be on another worker, which is told to close it too.
   * Otherwise both stay open, and whatever the old one still reports (e.g. its
   * lobby) overwrites the new one's.
   *
   * Connections are ordered the same way here as in {@link closeOlderConnection},
   * rather than by arrival, so that every worker agrees on which survives.
   */
  addClient(userID: number, client: Client) {
    const existing = this.activeClients.get(userID);
    if (existing && isNewerConnection(existing, client)) {
      // Already superseded, e.g. two sockets opened in the same millisecond.
      // `existing` was announced when it registered, which is all that other
      // workers need to close their older connections, so announce nothing.
      client.close(REPLACED_CLOSE_CODE, REPLACED_CLOSE_REASON);
      return;
    }

    existing?.close(REPLACED_CLOSE_CODE, REPLACED_CLOSE_REASON);
    this.activeClients.set(userID, client);

    if (cluster.isWorker) {
      sendClusterMessage({
        type: ClusterMessageType.PubSub,
        payload: {
          key: WS_USER_CONNECTED_KEY,
          userID,
          connectionID: client.connectionID,
          connectedAt: client.connectedAt
        } satisfies UserConnectedPayload
      });
    }
  }

  removeClient(userID: number, client: Client) {
    // Only remove if this is still the active socket for the user; a newer
    // connection may have already replaced it.
    if (this.activeClients.get(userID) === client) {
      this.activeClients.delete(userID);
    }
  }

  getClient(userID: number): Client | undefined {
    return this.activeClients.get(userID);
  }

  /**
   * Broadcast a message to all players. If a string is passed, it *must* be
   * serialized first with instanceToPlain.
   */
  broadcastToAll<T>(message: WsResponseDto<T> | string) {
    this.dispatch({
      key: WS_BROADCAST_ALL_KEY,
      message:
        typeof message === 'string' ? message : serializeWsMessage(message)
    });
  }

  /**
   * Broadcast a message to a collection of players.
   * If a string is passed, it *must* be serialized first with instanceToPlain.
   */
  broadcastToUsers<T>(userIDs: number[], message: WsResponseDto<T> | string) {
    this.dispatch({
      key: WS_BROADCAST_USERS_KEY,
      userIDs,
      message:
        typeof message === 'string' ? message : serializeWsMessage(message)
    });
  }

  private dispatch(payload: PubSubPayload) {
    if (cluster.isWorker) {
      // Round-trip via the primary so every worker (including this one) gets a
      // chance to deliver to its own sockets.
      sendClusterMessage({ type: ClusterMessageType.PubSub, payload });
    } else {
      // Single-process mode: no IPC, deliver straight to our own sockets.
      this.deliver(payload);
    }
  }

  private deliver(payload: PubSubPayload) {
    if (payload.key === WS_USER_CONNECTED_KEY) {
      this.closeOlderConnection(payload);
      return;
    }

    if (payload.key === WS_BROADCAST_ALL_KEY) {
      for (const client of this.activeClients.values()) {
        this.send(client, payload.message);
      }
    } else if (payload.key === WS_BROADCAST_USERS_KEY) {
      for (const userID of payload.userIDs) {
        this.send(this.activeClients.get(userID), payload.message);
      }
    }
  }

  /**
   * Close this worker's connection for the user if it's older than the one
   * that just opened. Two connections opening at once on different workers
   * each hear about the other, so comparing them like this rather than by
   * arrival leaves exactly one open.
   */
  private closeOlderConnection(payload: UserConnectedPayload) {
    const existing = this.activeClients.get(payload.userID);
    if (!existing || existing.connectionID === payload.connectionID) return;

    if (isNewerConnection(payload, existing)) {
      existing.close(REPLACED_CLOSE_CODE, REPLACED_CLOSE_REASON);
    }
  }

  private send(client: Client | undefined, data: string) {
    if (client?.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

/**
 * Serialize a message exactly as clients receive it, with the same
 * class-transformer behavior as ClassSerializerInterceptor has on HTTP/WS
 * responses.
 */
export function serializeWsMessage<T>(message: WsResponseDto<T>): string {
  return JSON.stringify(instanceToPlain(message));
}

/**
 * Whether `a` is the newer of two connections. Opening time, with the
 * connection ID breaking ties, so it's the same on every worker.
 */
export function isNewerConnection(
  a: Pick<Client, 'connectedAt' | 'connectionID'>,
  b: Pick<Client, 'connectedAt' | 'connectionID'>
): boolean {
  return a.connectedAt !== b.connectedAt
    ? a.connectedAt > b.connectedAt
    : a.connectionID > b.connectionID;
}
