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

// A download: PDF or image.
export function sendFile(res, { name, type, content }) {
  res.attachment(name); // handles non-English file names
  res.set({ 'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
  res.send(content);
}

export function sendNoContent(res) {
  res.status(204).end();
}
