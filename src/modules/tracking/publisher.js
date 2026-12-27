import { afterCommit } from '../../lib/afterCommit.js';
import { keys } from '../../redis.js';
import { livePositions, toMessage } from './state.js';

// order is a row of the orders table, as it was committed. A viewer who subscribes after the count
// loses nothing: the snapshot is read after subscribing, so it already has this change.
export const publishOrder = ({ redis: { commands } }, order) => afterCommit(async () => {
  const channel = keys.orderChannel(order.id);
  const [, viewers] = await commands.pubsub('NUMSUB', channel);
  if (!viewers) return;
  const positions = await livePositions(commands, [order]);
  await commands.publish(channel, JSON.stringify(toMessage('status', order, positions.get(order.id))));
});
