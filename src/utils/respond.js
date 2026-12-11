export function sendOk(res, data = null, meta) {
  res.status(200).json({ success: true, data, ...(meta && { meta }) });
}

export function sendCreated(res, data) {
  res.status(201).json({ success: true, data });
}

// For a 201 that the contract gives no body.
export function sendCreatedEmpty(res) {
  res.status(201).end();
}

export function sendNoContent(res) {
  res.status(204).end();
}
