const crypto = require('crypto');
const { isDesktopDriveJunkName } = require('../lib/desktopDriveJunk');
const {
  joinDavPath,
  parseDestinationPath,
  splitDavPath,
  xmlEscape,
} = require('../lib/desktopDrivePaths');
const engine = require('../lib/desktopDriveEngine');
const { requireDesktopDelete, requireDesktopWrite } = require('../lib/desktopDriveAuth');

function davPath(req) {
  const url = req.originalUrl || req.url || '';
  const pathOnly = url.split('?')[0];
  return splitDavPath(pathOnly);
}

function hrefFor(segments) {
  return xmlEscape(joinDavPath(segments));
}

function httpDate(value) {
  const date = value ? new Date(value) : new Date();
  return date.toUTCString();
}

function formatSize(size) {
  if (size == null || !Number.isFinite(Number(size))) return '0';
  return String(Number(size));
}

function propfindXml(entries) {
  const bodies = entries
    .map((entry) => {
      const isFolder = entry.type !== 'file';
      const extra = isFolder
        ? `<D:resourcetype><D:collection/></D:resourcetype>`
        : `<D:resourcetype/><D:getcontentlength>${formatSize(entry.size)}</D:getcontentlength><D:getcontenttype>${xmlEscape(entry.mime || 'application/octet-stream')}</D:getcontenttype>`;
      return `<D:response>
  <D:href>${hrefFor(entry.segments)}</D:href>
  <D:propstat>
    <D:prop>
      <D:displayname>${xmlEscape(entry.name)}</D:displayname>
      <D:getlastmodified>${httpDate(entry.lastModified)}</D:getlastmodified>
      ${extra}
      <D:supportedlock>
        <D:lockentry>
          <D:lockscope><D:exclusive/></D:lockscope>
          <D:locktype><D:write/></D:locktype>
        </D:lockentry>
      </D:supportedlock>
    </D:prop>
    <D:status>HTTP/1.1 200 OK</D:status>
  </D:propstat>
</D:response>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
${bodies}
</D:multistatus>`;
}

function lockDiscoveryXml(href, token, timeoutSeconds) {
  return `<?xml version="1.0" encoding="utf-8"?>
<D:prop xmlns:D="DAV:">
  <D:lockdiscovery>
    <D:activelock>
      <D:locktype><D:write/></D:locktype>
      <D:lockscope><D:exclusive/></D:lockscope>
      <D:depth>0</D:depth>
      <D:timeout>Second-${timeoutSeconds}</D:timeout>
      <D:locktoken><D:href>opaquelocktoken:${xmlEscape(token)}</D:href></D:locktoken>
      <D:lockroot><D:href>${xmlEscape(href)}</D:href></D:lockroot>
    </D:activelock>
  </D:lockdiscovery>
</D:prop>`;
}

function sendXml(res, status, xml) {
  res.status(status);
  res.set('Content-Type', 'application/xml; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(xml);
}

function sendPlain(res, status, message) {
  res.status(status).type('text/plain').send(message);
}

function childrenEntries(node, parentSegments) {
  return (node.children || []).map((child) => ({
    type: child.type,
    name: child.name,
    segments: [...parentSegments, child.name],
    size: child.size,
    mime: child.mime,
    lastModified: child.createdAt || child.lastModified,
  }));
}

function attachEmployee(node, employeeId) {
  if (node && node.space === 'personal') node.employeeId = employeeId;
  return node;
}

async function handleOptions(req, res) {
  res.set('Allow', 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, COPY, MOVE, LOCK, UNLOCK');
  res.set('DAV', '1, 2');
  res.set('MS-Author-Via', 'DAV');
  res.status(200).end();
}

async function handlePropfind(req, res, node, segments) {
  const depth = String(req.headers.depth || '1').toLowerCase();
  const selfEntry = {
    type: node.type === 'file' ? 'file' : 'folder',
    name: segments[segments.length - 1] || 'Leadify Documents',
    segments,
    size: node.row?.file_size,
    mime: node.row?.mime_type,
    lastModified: node.row?.created_at,
  };
  const entries = [selfEntry];
  if (depth !== '0' && node.type !== 'file') {
    entries.push(...childrenEntries(node, segments));
  }
  sendXml(res, 207, propfindXml(entries));
}

async function handleGet(req, res, node) {
  if (node.type !== 'file') {
    return sendPlain(res, 405, 'Not a file');
  }
  const { buffer, mime, size } = await engine.downloadFile(req.driveAuth.supabase, node.row);
  res.set('Content-Type', mime);
  res.set('Content-Length', String(size));
  res.set('ETag', `"${node.row.row_id}-${node.row.storage_path}"`);
  res.set('Last-Modified', httpDate(node.row.created_at));
  if (req.method === 'HEAD') return res.status(200).end();
  return res.status(200).send(buffer);
}

async function handlePut(req, res, node, segments) {
  if (!requireDesktopWrite(req, res)) return;
  const name = segments[segments.length - 1];
  if (isDesktopDriveJunkName(name)) {
    return res.status(201).end();
  }
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
  const contentType = req.headers['content-type'];
  if (node.type === 'file') {
    await engine.replaceFile(req.driveAuth.supabase, node.row, body, contentType);
    await engine.audit(req.driveAuth.supabase, 'put', joinDavPath(segments), node.row.source, String(node.row.row_id), 'ok', null);
    return res.status(204).end();
  }
  if (node.type === 'missing' && node.createIn) {
    node.employeeId = req.driveAuth.employeeId;
    await engine.uploadAndInsert(
      req.driveAuth.supabase,
      node,
      name,
      body,
      contentType,
      req.driveAuth.email,
    );
    await engine.audit(req.driveAuth.supabase, 'put', joinDavPath(segments), node.createIn, null, 'ok', name);
    return res.status(201).end();
  }
  return sendPlain(res, 409, 'Cannot create a file here');
}

async function handleMkcol(req, res, node, segments) {
  if (!requireDesktopWrite(req, res)) return;
  const title = segments[segments.length - 1];
  if (node.type === 'folder') return res.status(201).end();
  if (node.type !== 'missing') return sendPlain(res, 405, 'Already exists');
  const parentSegments = segments.slice(0, -1);
  const parent = attachEmployee(
    await engine.resolvePath(req.driveAuth.supabase, parentSegments, req.driveAuth.employeeId),
    req.driveAuth.employeeId,
  );
  if (parent.type !== 'folder' && parent.type !== 'space') {
    return sendPlain(res, 409, 'Parent folder is missing');
  }
  parent.employeeId = req.driveAuth.employeeId;
  await engine.mkdir(req.driveAuth.supabase, parent, title);
  await engine.audit(req.driveAuth.supabase, 'mkcol', joinDavPath(segments), parent.space, null, 'ok', title);
  return res.status(201).end();
}

async function handleDelete(req, res, node, segments) {
  if (!requireDesktopDelete(req, res)) return;
  if (node.type === 'missing' || node.type === 'root' || node.type === 'space') {
    return sendPlain(res, 403, 'Cannot delete this location');
  }
  await engine.trashNode(req.driveAuth.supabase, node);
  await engine.audit(
    req.driveAuth.supabase,
    'delete',
    joinDavPath(segments),
    node.row?.source || node.space,
    node.row ? String(node.row.row_id) : node.folderId,
    'ok',
    'trash',
  );
  return res.status(204).end();
}

async function handleCopyOrMove(req, res, node, segments, isMove) {
  if (!requireDesktopWrite(req, res)) return;
  const destSegments = parseDestinationPath(req.headers.destination);
  if (!destSegments.length) return sendPlain(res, 400, 'Destination required');
  if (isDesktopDriveJunkName(destSegments[destSegments.length - 1])) return res.status(201).end();
  const overwrite = String(req.headers.overwrite || 'T').toUpperCase() !== 'F';
  const dest = attachEmployee(
    await engine.resolvePath(req.driveAuth.supabase, destSegments, req.driveAuth.employeeId),
    req.driveAuth.employeeId,
  );
  const destName = destSegments[destSegments.length - 1];
  const destParent = attachEmployee(
    await engine.resolvePath(req.driveAuth.supabase, destSegments.slice(0, -1), req.driveAuth.employeeId),
    req.driveAuth.employeeId,
  );
  destParent.employeeId = req.driveAuth.employeeId;

  if (dest.type === 'file' && !overwrite) return sendPlain(res, 412, 'Destination exists');
  if (isMove) {
    const destFolderNode = dest.type === 'file' ? destParent : dest.type === 'missing' ? destParent : dest;
    destFolderNode.client = destFolderNode.client || destParent.client;
    destFolderNode.space = destFolderNode.space || destParent.space;
    destFolderNode.folderId = dest.type === 'missing' || dest.type === 'file' ? destParent.folderId : dest.folderId;
    await engine.renameOrMove(req.driveAuth.supabase, node, destFolderNode, destName);
    return res.status(overwrite && dest.type === 'file' ? 204 : 201).end();
  }
  const copyInto = dest.type === 'missing' ? destParent : destParent;
  copyInto.createIn =
    dest.createIn ||
    (copyInto.space === 'clients' ? 'lead' : copyInto.space === 'office' ? 'office' : copyInto.space === 'personal' ? 'personal' : 'staff_meeting');
  copyInto.folderId = dest.type === 'missing' ? destParent.folderId : dest.folderId;
  copyInto.client = dest.client || destParent.client;
  copyInto.officeSpace = dest.officeSpace || destParent.officeSpace;
  copyInto.meeting = dest.meeting || destParent.meeting;
  copyInto.employeeId = req.driveAuth.employeeId;
  await engine.copyFile(req.driveAuth.supabase, node, copyInto, destName, req.driveAuth.email);
  return res.status(201).end();
}

async function handleLock(req, res, node, segments) {
  if (node.type !== 'file') return sendPlain(res, 403, 'Only files can be locked');
  const token = crypto.randomUUID();
  const timeout = 600;
  try {
    await engine.lockAcquire(req.driveAuth.supabase, node.row, token, timeout);
  } catch (err) {
    if (err.status === 423) return sendPlain(res, 423, 'Locked');
    throw err;
  }
  const href = joinDavPath(segments);
  res.set('Lock-Token', `<opaquelocktoken:${token}>`);
  sendXml(res, 200, lockDiscoveryXml(href, token, timeout));
}

function lockTokenFromHeader(req) {
  const raw = String(req.headers['lock-token'] || '');
  const match = raw.match(/opaquelocktoken:([^>]+)/i);
  return match ? match[1].trim() : null;
}

async function handleUnlock(req, res, node) {
  if (node.type !== 'file') return sendPlain(res, 403, 'Only files can be unlocked');
  await engine.lockRelease(req.driveAuth.supabase, node.row, lockTokenFromHeader(req));
  return res.status(204).end();
}

async function desktopDriveDavHandler(req, res) {
  res.set('DAV', '1, 2');
  res.set('MS-Author-Via', 'DAV');
  try {
    if (req.method === 'OPTIONS') return handleOptions(req, res);

    const segments = davPath(req);
    const node = attachEmployee(
      await engine.resolvePath(req.driveAuth.supabase, segments, req.driveAuth.employeeId),
      req.driveAuth.employeeId,
    );

    if (req.method === 'PROPFIND') {
      if (node.type === 'missing') return sendPlain(res, 404, 'Not found');
      return handlePropfind(req, res, node, segments);
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (node.type === 'missing') return sendPlain(res, 404, 'Not found');
      return handleGet(req, res, node);
    }
    if (req.method === 'PUT') return handlePut(req, res, node, segments);
    if (req.method === 'MKCOL') return handleMkcol(req, res, node, segments);
    if (req.method === 'DELETE') {
      if (node.type === 'missing') return sendPlain(res, 404, 'Not found');
      return handleDelete(req, res, node, segments);
    }
    if (req.method === 'COPY' || req.method === 'MOVE') {
      if (node.type === 'missing') return sendPlain(res, 404, 'Not found');
      return handleCopyOrMove(req, res, node, segments, req.method === 'MOVE');
    }
    if (req.method === 'LOCK') {
      if (node.type === 'missing') return sendPlain(res, 404, 'Not found');
      return handleLock(req, res, node, segments);
    }
    if (req.method === 'UNLOCK') {
      if (node.type === 'missing') return sendPlain(res, 404, 'Not found');
      return handleUnlock(req, res, node);
    }
    return sendPlain(res, 405, 'Method not allowed');
  } catch (err) {
    console.error('WebDAV error:', err);
    const status = Number(err.status) || (String(err.code) === '55P03' ? 423 : 500);
    return sendPlain(res, status, err.message || 'WebDAV error');
  }
}

module.exports = {
  desktopDriveDavHandler,
  propfindXml,
};
