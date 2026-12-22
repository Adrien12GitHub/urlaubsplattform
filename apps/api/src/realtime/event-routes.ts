import type { FastifyInstance } from 'fastify';
import { requireActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import type { LiveEvent, RealtimeHub } from './realtime-hub.ts';

/** Hält Proxys offen und prüft dabei, ob die Sitzung noch gilt */
const HEARTBEAT_MS = 25_000;

/**
 * Server-Sent Events: ein Strom je geöffneter Ansicht. Übertragen wird nur, welche Reise sich geändert hat – nie
 * Inhalte. Damit kann über diesen Weg weder eine interne Notiz noch ein fremder Name nach außen gelangen.
 */
export async function eventRoutes(app: FastifyInstance, opts: { db: Db; hub: RealtimeHub }) {
  const open = new Set<() => void>();

  app.get('/api/events', async (request, reply) => {
    const actor = await requireActor(opts.db, request);
    const stream = reply.raw;
    reply.hijack();
    stream.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    });
    const send = (event: LiveEvent) => stream.write(`event: changed\ndata: ${JSON.stringify(event)}\n\n`);
    const unsubscribe = opts.hub.subscribe({ actor, send });
    const heartbeat = setInterval(() => {
      requireActor(opts.db, request).then(
        () => stream.write(': ping\n\n'),
        () => close(),
      );
    }, HEARTBEAT_MS);
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
      open.delete(close);
      if (!stream.writableEnded) stream.end();
    };
    open.add(close);
    stream.on('close', close);
    stream.write('retry: 2000\nevent: ready\ndata: {}\n\n');
  });

  // Offene Ströme würden das Herunterfahren sonst blockieren.
  app.addHook('preClose', async () => {
    for (const close of [...open]) close();
  });
}
