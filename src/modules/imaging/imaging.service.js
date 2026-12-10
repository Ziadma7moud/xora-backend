import { ImagingRequest, Visit, XrayImage } from '../../models/index.js';
import { toImagingRequests } from '../../services/serializers.js';
import { ApiError } from '../../utils/ApiError.js';
import { paging } from '../../utils/pagination.js';

// Longest waiting first. Requests of cancelled visits are left out.
export async function list(query, user) {
  const { page, limit, skip } = paging(query);
  const filter = { visitId: { $nin: await Visit.distinct('_id', { status: 'cancelled' }) } };
  if (query.status) filter.status = query.status;
  if (query.uploadedBy) {
    if (query.uploadedBy !== 'me') {
      throw ApiError.validation('uploadedBy must be "me"', { uploadedBy: 'must be "me"' });
    }
    filter._id = { $in: await XrayImage.distinct('imagingRequestId', { uploadedBy: user._id }) };
  }

  const [found, total] = await Promise.all([
    ImagingRequest.find(filter).sort({ requestedAt: 1, _id: 1 }).skip(skip).limit(limit),
    ImagingRequest.countDocuments(filter),
  ]);
  return { items: await toImagingRequests(found), meta: { page, limit, total } };
}

export async function getDetails(id) {
  const request = await ImagingRequest.findById(id);
  if (!request) throw ApiError.notFound('Imaging request not found');
  const [data] = await toImagingRequests([request]);
  return data;
}
