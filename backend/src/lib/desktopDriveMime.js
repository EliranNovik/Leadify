const MIME_BY_EXT = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'application/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  rtf: 'application/rtf',
  zip: 'application/zip',
};

function guessDesktopDriveMime(fileName, fallback) {
  const header = String(fallback || '').trim().toLowerCase();
  if (header && header !== 'application/octet-stream' && header !== 'binary/octet-stream') {
    return header;
  }
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function sanitizeStorageBase(fileName) {
  return String(fileName || 'file').replace(/[^\w.\-()+\s]/g, '_').slice(0, 180) || 'file';
}

function newCaseStoragePath(leadNumber, fileName) {
  const leadSeg = String(leadNumber || 'case').replace(/[^\w.\-()+]/g, '_').slice(0, 120) || 'case';
  return `case-documents/${leadSeg}/_root/${Date.now()}_${sanitizeStorageBase(fileName)}`;
}

function newMeetingStoragePath(meetingId, fileName) {
  return `staff-meetings/${String(meetingId)}/${Date.now()}_${sanitizeStorageBase(fileName)}`;
}

function newOfficeStoragePath(departmentId, fileName) {
  const prefix = departmentId == null ? 'office' : `office/dept-${departmentId}`;
  return `${prefix}/${Date.now()}_${sanitizeStorageBase(fileName)}`;
}

function newPersonalStoragePath(employeeId, fileName) {
  return `${employeeId}/${Date.now()}_${sanitizeStorageBase(fileName)}`;
}

module.exports = {
  guessDesktopDriveMime,
  newCaseStoragePath,
  newMeetingStoragePath,
  newOfficeStoragePath,
  newPersonalStoragePath,
  sanitizeStorageBase,
};
