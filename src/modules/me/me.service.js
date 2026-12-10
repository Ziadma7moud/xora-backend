import { User } from '../../models/index.js';
import { toUser } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';

export async function updateProfile(user, changes) {
  for (const [field, value] of Object.entries(changes)) {
    if (value !== undefined) user.set(field, value);
  }
  await user.save();
  return toUser(user);
}

// Logs out every session that started before this moment.
export async function changePassword(userId, currentPassword, newPassword) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw ApiError.validation('The current password is wrong', { currentPassword: 'is wrong' });
  }
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  await user.save();
}
