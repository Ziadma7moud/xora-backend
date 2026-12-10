import { Notification } from '../../models/index.js';
import { toNotification } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { paging } from '../../utils/pagination.js';

// The same message to each of these staff members.
export async function notify(userIds, message) {
  await Notification.insertMany(userIds.map((user) => ({ ...message, user })));
}

export async function list(userId, query) {
  const { page, limit, skip } = paging(query);
  const filter = { user: userId };
  if (query.unread !== undefined) filter.read = String(query.unread) !== 'true';

  const [found, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    Notification.countDocuments(filter),
  ]);
  return { items: found.map(toNotification), meta: { page, limit, total } };
}

export async function markRead(userId, id) {
  // Someone else's notification looks like one that does not exist.
  const { matchedCount } = await Notification.updateOne({ _id: id, user: userId }, { read: true });
  if (!matchedCount) throw ApiError.notFound('Notification not found');
}

export async function markAllRead(userId) {
  await Notification.updateMany({ user: userId, read: false }, { read: true });
}
