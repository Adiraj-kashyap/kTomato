import { Redis } from 'ioredis';

export const keys = {
  geo: 'geo:riders',
  seen: 'riders:seen',
  riderLocation: (id) => `rider:${id}:loc`,
  riderOrders: (id) => `rider:${id}:orders`,
  orderLive: (id) => `order:${id}:live`,
  orderChannel: (id) => `ch:order:${id}`,
};

// exec() resolves even when a command in it failed.
export async function run(pipeline) {
  const replies = await pipeline.exec();
  const failed = replies.find(([err]) => err);
  if (failed) throw failed[0];
  return replies.map(([, reply]) => reply);
}

// Three connections: a blocked queue call or a subscription must not hold up pings.
export function createRedis({ redisUrl }) {
  const connect = (name, options) => new Redis(redisUrl, { connectTimeout: 5000, ...options })
    .on('error', (err) => console.error(`redis ${name}:`, err.code || err.message));
  const clients = {
    commands: connect('commands', { maxRetriesPerRequest: 1, commandTimeout: 2000 }),
    subscriber: connect('subscriber', { maxRetriesPerRequest: null }),
    queue: connect('queue', { maxRetriesPerRequest: null }), // BullMQ requires null
  };
  return { ...clients, close: () => Object.values(clients).forEach((client) => client.disconnect()) };
}
