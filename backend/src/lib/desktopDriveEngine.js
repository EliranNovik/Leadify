const serviceSupabase = require('../config/supabase');
const {
  ROOT_SPACES,
  clientFolderLabel,
  decodeLeadNumberFromSegment,
  expandLeadCaseDocumentLeadNumbers,
  parseClientFolderLabel,
  safeSegment,
  sameCaseMove,
  spaceFromSegment,
} = require('./desktopDrivePaths');
const {
  guessDesktopDriveMime,
  newCaseStoragePath,
  newMeetingStoragePath,
  newOfficeStoragePath,
  newPersonalStoragePath,
} = require('./desktopDriveMime');

const CASE_BUCKET = 'lead-sub-efforts-documents';
const OFFICE_BUCKET = 'office-documents';
const PERSONAL_BUCKET = 'employee-personal-files';
const FOLDER_SELECT =
  'id, parent_id, scope_type, scope_key, classification_id, area, title, path, depth, sort_order, created_at';

function rpcError(error, fallback) {
  const err = new Error(error?.message || fallback);
  err.code = error?.code;
  err.status = String(error?.code) === '55P03' ? 423 : 403;
  return err;
}

async function audit(supabase, verb, path, source, rowId, result, detail) {
  await supabase.rpc('document_engine_audit', {
    p_verb: verb,
    p_path: path || null,
    p_source: source || null,
    p_row_id: rowId || null,
    p_result: result || 'ok',
    p_detail: detail || null,
  });
}

const LEAD_LOOKUP_CHUNK = 400;

function chunk(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function legacySubCaseParts(key) {
  const match = /^(\d+)\/(\d+)$/.exec(decodeLeadNumberFromSegment(key).replace(/^[LC]/i, '').trim());
  if (!match) return null;
  const suffix = Number(match[2]);
  return suffix >= 2 ? { base: match[1], suffix } : null;
}

async function readLegacySubCaseNames(supabase, keys) {
  const names = new Map();
  const parts = new Map();
  for (const key of keys) {
    const part = legacySubCaseParts(key);
    if (part) parts.set(key, part);
  }
  if (parts.size === 0) return names;

  const bases = [...new Set([...parts.values()].map((part) => part.base))];
  const { data, error } = await supabase
    .from('leads_lead')
    .select('id, lead_number, manual_id, name, master_id')
    .in('master_id', bases)
    .order('id', { ascending: true });
  if (error) return names;

  const siblings = new Map();
  for (const row of data || []) {
    const base = String(row?.master_id ?? '').trim();
    const known = siblings.get(base);
    if (known) known.push(row);
    else siblings.set(base, [row]);
  }

  const byNumber = new Map();
  for (const [base, list] of siblings) {
    list.forEach((row, index) => {
      const own = String(row?.id ?? '').trim();
      const itsOwnMaster = own !== '' && own === String(row?.master_id ?? '').trim();
      byNumber.set(`${base}/${itsOwnMaster ? 1 : index + 2}`, row);
    });
  }

  for (const [key, { base, suffix }] of parts) {
    const row = byNumber.get(`${base}/${suffix}`);
    const name = String(row?.name || '').trim();
    if (name) names.set(key, name);
  }
  return names;
}

function rememberLeadName(names, askedFor, row) {
  const name = String(row?.name || '').trim();
  if (!name) return;
  const keys = [row.id, row.lead_number, row.manual_id]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean);
  for (const key of keys) {
    const leadNumber = askedFor.get(key);
    if (leadNumber && !names.has(leadNumber)) names.set(leadNumber, name);
  }
}

async function readNamedRows(table, column, values, askedFor, names) {
  if (!values.length) return;
  for (const part of chunk(values, LEAD_LOOKUP_CHUNK)) {
    const { data, error } = await serviceSupabase
      .from(table)
      .select('id, lead_number, manual_id, name')
      .in(column, part);
    if (error) {
      console.error('Desktop drive lead names:', table, column, error.message);
      return;
    }
    for (const row of data || []) rememberLeadName(names, askedFor, row);
  }
}

async function fetchLeadNames(_userSupabase, leadNumbers) {
  const wanted = [...new Set((leadNumbers || []).map((n) => String(n || '').trim()).filter(Boolean))];
  const names = new Map();
  if (!wanted.length) return names;

  const formsOf = new Map(
    wanted.map((key) => [key, expandLeadCaseDocumentLeadNumbers(key, decodeLeadNumberFromSegment(key))]),
  );
  const askedFor = new Map();
  for (const key of wanted) askedFor.set(key.toLowerCase(), key);
  for (const [key, forms] of formsOf) {
    for (const form of forms) {
      const lower = String(form || '').toLowerCase();
      if (lower && !askedFor.has(lower)) askedFor.set(lower, key);
    }
  }

  const numericIds = wanted.filter((value) => /^\d+$/.test(value));
  await readNamedRows('leads_lead', 'id', numericIds, askedFor, names);

  const remaining = wanted.filter((key) => !names.has(key));
  if (remaining.length) {
    const remainingForms = [...new Set(remaining.flatMap((key) => formsOf.get(key) || [key]))];
    await Promise.all([
      readNamedRows('leads', 'lead_number', remainingForms, askedFor, names),
      readNamedRows('leads', 'manual_id', remainingForms, askedFor, names),
      readNamedRows('leads_lead', 'manual_id', remainingForms, askedFor, names),
    ]);
  }

  const missing = wanted.filter((key) => !names.has(key));
  if (missing.length) {
    const sub = await readLegacySubCaseNames(serviceSupabase, missing);
    for (const [key, name] of sub) {
      if (!names.has(key)) names.set(key, name);
    }
  }

  if (names.size < wanted.length) {
    console.log(`Desktop drive named ${names.size}/${wanted.length} client folders`);
  }
  return names;
}

async function listClientCases(supabase) {
  const { data, error } = await supabase
    .from('document_index_cases')
    .select('lead_number, file_count, last_added')
    .order('last_added', { ascending: false, nullsFirst: false })
    .limit(2000);
  if (error) throw error;
  const rows = data || [];
  const names = await fetchLeadNames(
    supabase,
    rows.map((r) => r.lead_number),
  );
  return rows.map((row) => {
    const leadNumber = String(row.lead_number);
    return {
      leadNumber,
      fileCount: Number(row.file_count || 0),
      lastAdded: row.last_added,
      label: clientFolderLabel(names.get(leadNumber), leadNumber),
    };
  });
}

async function findCaseByLabel(supabase, label) {
  const parsed = parseClientFolderLabel(label);
  if (!parsed.leadNumber) return null;
  const aliases = expandLeadCaseDocumentLeadNumbers(parsed.leadNumber);
  const { data, error } = await supabase
    .from('document_index_cases')
    .select('lead_number, file_count, last_added')
    .in('lead_number', aliases)
    .limit(1);
  if (error) throw error;
  const row = (data || [])[0];
  return {
    leadNumber: row ? String(row.lead_number) : parsed.leadNumber,
    fileCount: Number(row?.file_count || 0),
    lastAdded: row?.last_added || null,
    label,
  };
}

async function listLeadFolders(supabase, leadNumber, parentId) {
  let query = supabase
    .from('document_folders')
    .select(FOLDER_SELECT)
    .eq('scope_type', 'lead')
    .in('scope_key', expandLeadCaseDocumentLeadNumbers(leadNumber));
  query = parentId ? query.eq('parent_id', parentId) : query.is('parent_id', null);
  const { data, error } = await query.order('title', { ascending: true }).limit(500);
  if (error) throw error;
  return data || [];
}

async function listLeadFiles(supabase, leadNumber, folderId) {
  let query = supabase
    .from('document_index')
    .select(
      'source, row_id, file_name, storage_bucket, storage_path, mime_type, file_size, created_at, folder_id, folder_path, scope_key, classification_id',
    )
    .eq('source', 'lead')
    .in('scope_key', expandLeadCaseDocumentLeadNumbers(leadNumber));
  query = folderId ? query.eq('folder_id', folderId) : query.is('folder_id', null);
  const { data, error } = await query.order('file_name', { ascending: true }).limit(500);
  if (error) throw error;
  return data || [];
}

async function walkLeadFolder(supabase, leadNumber, segments) {
  let parentId = null;
  const walked = [];
  for (const title of segments) {
    const folders = await listLeadFolders(supabase, leadNumber, parentId);
    const folder = folders.find((f) => f.title === title);
    if (!folder) return { folder: null, parentId, remaining: segments.slice(walked.length), walked };
    walked.push(folder);
    parentId = folder.id;
  }
  return { folder: walked[walked.length - 1] || null, parentId, remaining: [], walked };
}

async function listOfficeSpaces(supabase) {
  const { data: departments } = await supabase
    .from('tenant_departement')
    .select('id, name')
    .order('name', { ascending: true });
  return [
    { scopeKey: 'admins', label: 'Admins', departmentId: null, matchScopeKeys: ['admins', 'office'] },
    ...(departments || []).map((d) => ({
      scopeKey: `dept-${d.id}`,
      label: String(d.name || `Department ${d.id}`),
      departmentId: d.id,
      matchScopeKeys: [`dept-${d.id}`],
    })),
  ];
}

async function listOfficeFolders(supabase, departmentId, parentId) {
  let query = supabase.from('office_document_folders').select('id, title, parent_id, department_id, sort_order, created_at');
  query = departmentId == null ? query.is('department_id', null) : query.eq('department_id', departmentId);
  query = parentId ? query.eq('parent_id', parentId) : query.is('parent_id', null);
  const { data, error } = await query.order('title', { ascending: true }).limit(500);
  if (error) throw error;
  return data || [];
}

async function listIndexFiles(supabase, source, scopeKeys, folderId) {
  let query = supabase
    .from('document_index')
    .select(
      'source, row_id, file_name, storage_bucket, storage_path, mime_type, file_size, created_at, folder_id, folder_path, scope_key, classification_id',
    )
    .eq('source', source);
  if (scopeKeys?.length) query = query.in('scope_key', scopeKeys);
  query = folderId ? query.eq('folder_id', folderId) : folderId === undefined ? query : query.is('folder_id', null);
  const { data, error } = await query.order('file_name', { ascending: true }).limit(500);
  if (error) throw error;
  return data || [];
}

async function listPersonalFolders(supabase, employeeId, parentId) {
  let query = supabase
    .from('employee_personal_folders')
    .select('id, title, parent_id, employee_id, sort_order, created_at')
    .eq('employee_id', employeeId);
  query = parentId ? query.eq('parent_id', parentId) : query.is('parent_id', null);
  const { data, error } = await query.order('title', { ascending: true }).limit(500);
  if (error) throw error;
  return data || [];
}

async function listMeetings(supabase) {
  const { data, error } = await supabase
    .from('document_index')
    .select('scope_key, scope_label, created_at')
    .eq('source', 'staff_meeting')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw error;
  const seen = new Map();
  for (const row of data || []) {
    const key = String(row.scope_key || '');
    if (!key || seen.has(key)) continue;
    seen.set(key, {
      meetingId: key,
      label: safeSegment(row.scope_label || `Meeting ${key}`),
    });
  }
  return [...seen.values()];
}

function fileNode(row) {
  return {
    type: 'file',
    name: row.file_name,
    row,
    mime: row.mime_type,
    size: row.file_size,
    createdAt: row.created_at,
  };
}

function folderNode(name, extra = {}) {
  return { type: 'folder', name, ...extra };
}

async function resolvePath(supabase, segments, employeeId) {
  if (!segments.length) {
    return {
      type: 'root',
      children: ROOT_SPACES.map((s) => folderNode(s.label, { space: s.key })),
    };
  }

  const space = spaceFromSegment(segments[0]);
  if (!space) return { type: 'missing' };

  if (space === 'clients') {
    if (segments.length === 1) {
      const cases = await listClientCases(supabase);
      return {
        type: 'space',
        space,
        children: cases.map((c) => folderNode(c.label, { leadNumber: c.leadNumber, lastModified: c.lastAdded })),
      };
    }
    const client = await findCaseByLabel(supabase, segments[1]);
    if (!client) return { type: 'missing' };
    const rest = segments.slice(2);
    const walked = await walkLeadFolder(supabase, client.leadNumber, rest);
    if (walked.remaining.length === 1 && !walked.folder && walked.remaining[0]) {
      const files = await listLeadFiles(supabase, client.leadNumber, walked.parentId);
      const file = files.find((f) => f.file_name === walked.remaining[0]);
      if (file) {
        return { type: 'file', space, client, folderId: walked.parentId, row: file, name: file.file_name };
      }
      return {
        type: 'missing',
        space,
        client,
        folderId: walked.parentId,
        name: walked.remaining[0],
        createIn: 'lead',
      };
    }
    if (walked.remaining.length > 0) {
      return { type: 'missing', space, client, folderId: walked.parentId };
    }
    const folderId = walked.folder?.id || null;
    const [folders, files] = await Promise.all([
      listLeadFolders(supabase, client.leadNumber, folderId),
      listLeadFiles(supabase, client.leadNumber, folderId),
    ]);
    return {
      type: 'folder',
      space,
      client,
      folderId,
      folder: walked.folder,
      name: walked.folder?.title || client.label,
      children: [
        ...folders.map((f) => folderNode(f.title, { folderId: f.id, classificationId: f.classification_id })),
        ...files.map(fileNode),
      ],
    };
  }

  if (space === 'office') {
    const spaces = await listOfficeSpaces(supabase);
    if (segments.length === 1) {
      return {
        type: 'space',
        space,
        children: spaces.map((s) => folderNode(s.label, { officeSpace: s })),
      };
    }
    const officeSpace = spaces.find((s) => s.label === segments[1] || s.scopeKey === segments[1]);
    if (!officeSpace) return { type: 'missing' };
    let parentId = null;
    const rest = segments.slice(2);
    for (let i = 0; i < rest.length; i += 1) {
      const folders = await listOfficeFolders(supabase, officeSpace.departmentId, parentId);
      const folder = folders.find((f) => f.title === rest[i]);
      if (!folder) {
        if (i === rest.length - 1) {
          const files = await listIndexFiles(supabase, 'office', officeSpace.matchScopeKeys, parentId);
          const file = files.find((f) => f.file_name === rest[i]);
          if (file) return { type: 'file', space, officeSpace, folderId: parentId, row: file, name: file.file_name };
          return {
            type: 'missing',
            space,
            officeSpace,
            folderId: parentId,
            name: rest[i],
            createIn: 'office',
          };
        }
        return { type: 'missing' };
      }
      parentId = folder.id;
    }
    const [folders, files] = await Promise.all([
      listOfficeFolders(supabase, officeSpace.departmentId, parentId),
      listIndexFiles(supabase, 'office', officeSpace.matchScopeKeys, parentId),
    ]);
    return {
      type: 'folder',
      space,
      officeSpace,
      folderId: parentId,
      name: rest[rest.length - 1] || officeSpace.label,
      children: [...folders.map((f) => folderNode(f.title, { folderId: f.id })), ...files.map(fileNode)],
    };
  }

  if (space === 'personal') {
    const rest = segments.slice(1);
    let parentId = null;
    for (let i = 0; i < rest.length; i += 1) {
      const folders = await listPersonalFolders(supabase, employeeId, parentId);
      const folder = folders.find((f) => f.title === rest[i]);
      if (!folder) {
        if (i === rest.length - 1) {
          const files = await listIndexFiles(supabase, 'personal', [String(employeeId)], parentId);
          const file = files.find((f) => f.file_name === rest[i]);
          if (file) return { type: 'file', space, folderId: parentId, row: file, name: file.file_name };
          return { type: 'missing', space, folderId: parentId, name: rest[i], createIn: 'personal' };
        }
        return { type: 'missing' };
      }
      parentId = folder.id;
    }
    const [folders, files] = await Promise.all([
      listPersonalFolders(supabase, employeeId, parentId),
      listIndexFiles(supabase, 'personal', [String(employeeId)], parentId),
    ]);
    return {
      type: 'folder',
      space,
      folderId: parentId,
      name: rest[rest.length - 1] || 'My space',
      children: [...folders.map((f) => folderNode(f.title, { folderId: f.id })), ...files.map(fileNode)],
    };
  }

  if (space === 'meetings') {
    const meetings = await listMeetings(supabase);
    if (segments.length === 1) {
      return {
        type: 'space',
        space,
        children: meetings.map((m) => folderNode(m.label, { meetingId: m.meetingId })),
      };
    }
    const meeting = meetings.find((m) => m.label === segments[1] || m.meetingId === segments[1]);
    if (!meeting) return { type: 'missing' };
    const files = await listIndexFiles(supabase, 'staff_meeting', [meeting.meetingId], undefined);
    if (segments.length === 2) {
      return {
        type: 'folder',
        space,
        meeting,
        name: meeting.label,
        children: files.map(fileNode),
      };
    }
    if (segments.length === 3) {
      const file = files.find((f) => f.file_name === segments[2]);
      if (file) return { type: 'file', space, meeting, row: file, name: file.file_name };
      return { type: 'missing', space, meeting, name: segments[2], createIn: 'staff_meeting' };
    }
    return { type: 'missing' };
  }

  return { type: 'missing' };
}

async function downloadFile(supabase, row) {
  const { data, error } = await supabase.storage.from(row.storage_bucket).download(row.storage_path);
  if (error) throw error;
  const buf = Buffer.from(await data.arrayBuffer());
  return { buffer: buf, mime: row.mime_type || 'application/octet-stream', size: buf.length };
}

async function uploadAndInsert(supabase, node, fileName, buffer, contentType, uploadedBy) {
  const mime = guessDesktopDriveMime(fileName, contentType);
  if (node.createIn === 'lead' || node.space === 'clients' || node.client) {
    const leadNumber = node.client.leadNumber;
    const storagePath = newCaseStoragePath(leadNumber, fileName);
    const { error: upErr } = await supabase.storage
      .from(CASE_BUCKET)
      .upload(storagePath, buffer, { contentType: mime, upsert: false });
    if (upErr) throw upErr;
    let classificationId = node.folder?.classification_id || null;
    if (!classificationId) {
      const { data: cls } = await supabase
        .from('case_document_classifications')
        .select('id')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .limit(1)
        .maybeSingle();
      classificationId = cls?.id || null;
    }
    const { data: inserted, error: insErr } = await supabase
      .from('lead_case_documents')
      .insert({
        lead_number: leadNumber,
        storage_path: storagePath,
        file_name: fileName,
        file_size: buffer.length,
        mime_type: mime,
        classification_id: classificationId,
        folder_id: node.folderId || null,
        uploaded_by: uploadedBy || null,
      })
      .select('id')
      .single();
    if (insErr) {
      await supabase.storage.from(CASE_BUCKET).remove([storagePath]);
      throw insErr;
    }
    return { source: 'lead', rowId: inserted.id, storagePath, bucket: CASE_BUCKET };
  }

  if (node.createIn === 'office' || node.space === 'office') {
    const storagePath = newOfficeStoragePath(node.officeSpace?.departmentId ?? null, fileName);
    const { error: upErr } = await supabase.storage
      .from(OFFICE_BUCKET)
      .upload(storagePath, buffer, { contentType: mime, upsert: false });
    if (upErr) throw upErr;
    const { data: inserted, error: insErr } = await supabase
      .from('office_documents')
      .insert({
        storage_path: storagePath,
        file_name: fileName,
        mime_type: mime,
        size_bytes: buffer.length,
        folder_id: node.folderId || null,
        department_id: node.officeSpace?.departmentId ?? null,
      })
      .select('id')
      .single();
    if (insErr) {
      await supabase.storage.from(OFFICE_BUCKET).remove([storagePath]);
      throw insErr;
    }
    return { source: 'office', rowId: String(inserted.id), storagePath, bucket: OFFICE_BUCKET };
  }

  if (node.createIn === 'personal' || node.space === 'personal') {
    const employeeId = node.employeeId;
    const storagePath = newPersonalStoragePath(employeeId, fileName);
    const { error: upErr } = await supabase.storage
      .from(PERSONAL_BUCKET)
      .upload(storagePath, buffer, { contentType: mime, upsert: false });
    if (upErr) throw upErr;
    const { data: inserted, error: insErr } = await supabase
      .from('employee_personal_files')
      .insert({
        employee_id: employeeId,
        storage_path: storagePath,
        file_name: fileName,
        mime_type: mime,
        size_bytes: buffer.length,
        folder_id: node.folderId || null,
      })
      .select('id')
      .single();
    if (insErr) {
      await supabase.storage.from(PERSONAL_BUCKET).remove([storagePath]);
      throw insErr;
    }
    return { source: 'personal', rowId: String(inserted.id), storagePath, bucket: PERSONAL_BUCKET };
  }

  if (node.createIn === 'staff_meeting' || node.space === 'meetings') {
    const meetingId = node.meeting?.meetingId;
    const storagePath = newMeetingStoragePath(meetingId, fileName);
    const { error: upErr } = await supabase.storage
      .from(CASE_BUCKET)
      .upload(storagePath, buffer, { contentType: mime, upsert: false });
    if (upErr) throw upErr;
    const { data: inserted, error: insErr } = await supabase
      .from('staff_meeting_documents')
      .insert({
        meeting_id: Number(meetingId),
        storage_path: storagePath,
        file_name: fileName,
        file_size: buffer.length,
        mime_type: mime,
        uploaded_by: uploadedBy || null,
        ai_summary_status: 'skipped',
      })
      .select('id')
      .single();
    if (insErr) {
      await supabase.storage.from(CASE_BUCKET).remove([storagePath]);
      throw insErr;
    }
    return { source: 'staff_meeting', rowId: inserted.id, storagePath, bucket: CASE_BUCKET };
  }

  throw new Error('Cannot create a file here');
}

async function replaceFile(supabase, row, buffer, contentType) {
  const mime = guessDesktopDriveMime(row.file_name, contentType || row.mime_type);
  const nextPath = row.storage_path.replace(/\/[^/]+$/, `/${Date.now()}_${sanitizeName(row.file_name)}`);
  const { error: upErr } = await supabase.storage
    .from(row.storage_bucket)
    .upload(nextPath, buffer, { contentType: mime, upsert: false });
  if (upErr) throw upErr;
  const { error } = await supabase.rpc('document_engine_replace_path', {
    p_source: row.source,
    p_row_id: String(row.row_id),
    p_storage_path: nextPath,
    p_file_size: buffer.length,
    p_mime_type: mime,
  });
  if (error) {
    await supabase.storage.from(row.storage_bucket).remove([nextPath]);
    throw rpcError(error, 'Could not save the document');
  }
  return { storagePath: nextPath };
}

function sanitizeName(fileName) {
  return String(fileName || 'file').replace(/[^\w.\-()+\s]/g, '_').slice(0, 180) || 'file';
}

async function mkdir(supabase, node, title) {
  const name = safeSegment(title);
  if (node.space === 'clients' && node.client) {
    const { data, error } = await supabase
      .from('document_folders')
      .insert({
        parent_id: node.folderId || null,
        scope_type: 'lead',
        scope_key: node.client.leadNumber,
        classification_id: node.folder?.classification_id || null,
        title: name,
      })
      .select(FOLDER_SELECT)
      .single();
    if (error) throw error;
    return data;
  }
  if (node.space === 'office' && node.officeSpace) {
    const { data, error } = await supabase
      .from('office_document_folders')
      .insert({
        parent_id: node.folderId || null,
        title: name,
        department_id: node.officeSpace.departmentId,
      })
      .select('id, title')
      .single();
    if (error) throw error;
    return data;
  }
  if (node.space === 'personal') {
    const { data, error } = await supabase
      .from('employee_personal_folders')
      .insert({
        parent_id: node.folderId || null,
        title: name,
        employee_id: node.employeeId,
      })
      .select('id, title')
      .single();
    if (error) throw error;
    return data;
  }
  throw new Error('Cannot create a folder here');
}

async function renameOrMove(supabase, sourceNode, destNode, destName) {
  if (sourceNode.type !== 'file') {
    throw Object.assign(new Error('Folder rename is not supported from the desktop yet'), { status: 403 });
  }
  if (sourceNode.space === 'clients' && destNode.space === 'clients') {
    if (!sameCaseMove(sourceNode.client.leadNumber, destNode.client?.leadNumber || sourceNode.client.leadNumber)) {
      const err = new Error('Cannot move documents between cases');
      err.status = 403;
      throw err;
    }
  } else if (sourceNode.space !== destNode.space) {
    const err = new Error('Cannot move documents between spaces');
    err.status = 403;
    throw err;
  }

  const row = sourceNode.row;
  if (destName && destName !== row.file_name) {
    const { error } = await supabase.rpc('document_engine_rename', {
      p_source: row.source,
      p_row_id: String(row.row_id),
      p_file_name: destName,
    });
    if (error) throw rpcError(error, 'Could not rename');
  }
  const destFolderId = destNode.folderId || null;
  if ((destFolderId || null) !== (row.folder_id || null) && row.source !== 'staff_meeting') {
    const { error } = await supabase.rpc('document_engine_move', {
      p_source: row.source,
      p_row_id: String(row.row_id),
      p_folder_id: destFolderId,
      p_dest_scope_key: destNode.client?.leadNumber || null,
    });
    if (error) throw rpcError(error, 'Could not move');
  }
}

async function copyFile(supabase, sourceNode, destNode, destName, uploadedBy) {
  if (sourceNode.type !== 'file') {
    const err = new Error('Can only copy files');
    err.status = 403;
    throw err;
  }
  const { buffer, mime } = await downloadFile(supabase, sourceNode.row);
  const target = destNode.type === 'missing' || destNode.type === 'folder' ? destNode : destNode;
  target.client = target.client || destNode.client || sourceNode.client;
  target.space = target.space || destNode.space || sourceNode.space;
  target.officeSpace = target.officeSpace || destNode.officeSpace;
  target.meeting = target.meeting || destNode.meeting;
  target.employeeId = target.employeeId || destNode.employeeId;
  target.folderId = destNode.folderId;
  target.createIn =
    destNode.createIn ||
    (destNode.space === 'clients' ? 'lead' : destNode.space === 'office' ? 'office' : destNode.space === 'personal' ? 'personal' : 'staff_meeting');
  return uploadAndInsert(supabase, target, destName || sourceNode.row.file_name, buffer, mime, uploadedBy);
}

async function trashNode(supabase, node) {
  if (node.type === 'file') {
    const { error } = await supabase.rpc('document_engine_soft_delete', {
      p_source: node.row.source,
      p_row_id: String(node.row.row_id),
    });
    if (error) throw rpcError(error, 'Could not delete');
    return;
  }
  if (node.folderId) {
    const kind = node.space === 'office' ? 'office' : node.space === 'personal' ? 'personal' : 'lead';
    const { error } = await supabase.rpc('document_engine_trash_folder', {
      p_folder_id: node.folderId,
      p_kind: kind,
    });
    if (error) throw rpcError(error, 'Could not delete folder');
    return;
  }
  const err = new Error('Cannot delete this location');
  err.status = 403;
  throw err;
}

async function lockAcquire(supabase, row, token, seconds) {
  const { data, error } = await supabase.rpc('document_engine_lock_acquire', {
    p_source: row.source,
    p_row_id: String(row.row_id),
    p_token: token,
    p_seconds: seconds || 600,
  });
  if (error) throw rpcError(error, 'Could not lock');
  return data;
}

async function lockRelease(supabase, row, token) {
  const { error } = await supabase.rpc('document_engine_lock_release', {
    p_source: row.source,
    p_row_id: String(row.row_id),
    p_token: token || null,
  });
  if (error) throw rpcError(error, 'Could not unlock');
}

module.exports = {
  audit,
  copyFile,
  downloadFile,
  lockAcquire,
  lockRelease,
  mkdir,
  renameOrMove,
  replaceFile,
  resolvePath,
  trashNode,
  uploadAndInsert,
};
