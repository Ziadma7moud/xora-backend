import { Schema } from 'mongoose';

// JSON output shared by every model: `id` instead of `_id`, and no password hash.
export function baseSchema(definition, options = {}) {
  return new Schema(definition, {
    timestamps: true,
    toJSON: {
      virtuals: true,
      versionKey: false,
      transform(doc, ret) {
        delete ret._id;
        delete ret.passwordHash;
        return ret;
      },
    },
    ...options,
  });
}

export const ref = (model, options = {}) => ({ type: Schema.Types.ObjectId, ref: model, ...options });
