import { isValidObjectId } from 'mongoose';
import { ActivityLog } from '../../models/index.js';
import { toActivityLog } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { paging } from '../../utils/pagination.js';

export async function list(query) {
  const { page, limit, skip } = paging(query);
  const filter = {};
  if (query.userId) {
    if (!isValidObjectId(query.userId)) {
      throw ApiError.validation('userId is not a user id', { userId: 'is not a user id' });
    }
    filter.user = query.userId;
  }
  if (query.module) filter.module = query.module;
  if (query.result) filter.result = query.result;
  if (query.from || query.to) {
    filter.at = {
      ...(query.from && { $gte: new Date(query.from) }),
      ...(query.to && { $lte: new Date(query.to) }),
    };
  }

  const [found, total] = await Promise.all([
    ActivityLog.find(filter).sort({ at: -1, _id: -1 }).skip(skip).limit(limit).populate('user'),
    ActivityLog.countDocuments(filter),
  ]);
  return { items: found.map(toActivityLog), meta: { page, limit, total } };
}
