export function sendOk(res, data = null, meta) {
  res.status(200).json({ success: true, data, ...(meta && { meta }) });
}

export function sendCreated(res, data) {
  res.status(201).json({ success: true, data });
}

export function sendNoContent(res) {
  res.status(204).end();
}
