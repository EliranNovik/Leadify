const supabase = require('../config/supabase');
const store = require('./emailIntakeStore');
const graphAuthService = require('./graphAuthService');
const graphMailboxSyncService = require('./graphMailboxSyncService');
const emailAttachmentStorage = require('./emailAttachmentStorageService');
const { OFFICE_EMAIL, normalizeEmail } = require('../lib/emailIntakeRelevance');
const {
  isHiddenEmailIntakeAttachment,
  attachmentReadingLabel,
  readAttachmentBuffer,
} = require('../lib/emailIntakeAttachments');

const CASE_DOCUMENTS_BUCKET = process.env.CASE_DOCUMENTS_STORAGE_BUCKET || 'lead-sub-efforts-documents';
const CLIENT_HEADER_FOLDER = 'ClientHeaderDocuments';
const MAX_ATTACHMENTS = 8;
const FILED_BY = 'Email Intake';

function safePathSegment(value, max = 80) {
  return String(value || 'file')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max) || 'file';
}

function decodePlaygroundAttachment(attachment) {
  const raw = String(attachment?.contentBase64 || attachment?.content_base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!raw) return null;
  try {
    const buffer = Buffer.from(raw, 'base64');
    if (!buffer.length) return null;
    return {
      name: attachment.name || 'attachment',
      contentType: attachment.contentType || attachment.content_type || 'application/octet-stream',
      buffer,
    };
  } catch {
    return null;
  }
}

async function persistOfficeAttachments(emailId, messageId) {
  if (!emailId || !messageId) return;
  try {
    const config = await store.loadConfig();
    const userId = await store.resolveOfficeMailboxUserId(config);
    if (!userId) return;
    const { accessToken } = await graphAuthService.getAccessTokenForUser(userId);
    if (!accessToken) return;
    await graphMailboxSyncService.persistGraphAttachmentsForEmail({
      emailId,
      messageId,
      accessToken,
      mailboxAddress: OFFICE_EMAIL,
    });
  } catch (error) {
    console.warn('Email intake could not persist attachments:', error.message || error);
  }
}

async function loadStoredUsableAttachments(emailId, messageId) {
  let stored = await emailAttachmentStorage.listStoredForEmail(emailId);
  let usable = stored.filter((row) => !isHiddenEmailIntakeAttachment(row) && row.storage_path);
  if (!usable.length) {
    await persistOfficeAttachments(emailId, messageId);
    stored = await emailAttachmentStorage.listStoredForEmail(emailId);
    usable = stored.filter((row) => !isHiddenEmailIntakeAttachment(row) && row.storage_path);
  }
  return usable.slice(0, MAX_ATTACHMENTS);
}

async function readStoredAttachment(emailId, attachment, model) {
  const downloaded = await emailAttachmentStorage.downloadStoredAttachment(emailId, attachment.id);
  if (!downloaded?.buffer?.length) {
    return attachmentReadingLabel(attachment, '');
  }
  try {
    const analysis = await readAttachmentBuffer(downloaded.buffer, {
      ...attachment,
      contentType: downloaded.contentType || attachment.contentType,
      name: downloaded.fileName || attachment.name,
    }, model);
    return attachmentReadingLabel(attachment, analysis);
  } catch (error) {
    console.warn('Email intake attachment reading failed:', error.message || error);
    return attachmentReadingLabel(attachment, '');
  }
}

async function prepareEmailIntakeAttachments(messages, { model } = {}) {
  const prepared = [];
  for (const row of messages || []) {
    const next = { ...row, attachments: Array.isArray(row.attachments) ? [...row.attachments] : [] };
    if (String(row?.direction || '') !== 'in' || !row?.id) {
      prepared.push(next);
      continue;
    }
    const playgroundFiles = (row.attachments || [])
      .map(decodePlaygroundAttachment)
      .filter(Boolean);
    if (playgroundFiles.length) {
      const readings = [];
      for (const file of playgroundFiles.slice(0, MAX_ATTACHMENTS)) {
        try {
          const analysis = await readAttachmentBuffer(file.buffer, file, model);
          readings.push(attachmentReadingLabel(file, analysis));
        } catch (error) {
          readings.push(attachmentReadingLabel(file, ''));
        }
      }
      next.attachments = playgroundFiles.map((file) => ({ name: file.name, contentType: file.contentType }));
      next.mediaAnalysis = readings.join('\n');
      next.media_filename = playgroundFiles.map((file) => file.name).join(', ');
      next.message_type = 'document';
      prepared.push(next);
      continue;
    }

    if (!row.message_id) {
      prepared.push(next);
      continue;
    }
    const usable = await loadStoredUsableAttachments(row.id, row.message_id);
    next.attachments = usable.map((att) => ({
      id: att.id,
      name: att.name,
      contentType: att.contentType,
      size: att.size,
      storage_path: att.storage_path,
    }));
    if (usable.length) {
      const readings = [];
      for (const attachment of usable) {
        readings.push(await readStoredAttachment(row.id, attachment, model));
      }
      next.mediaAnalysis = readings.join('\n');
      next.media_filename = usable.map((att) => att.name).join(', ');
      next.message_type = 'document';
    }
    prepared.push(next);
  }
  return prepared;
}

async function resolveSequenceOfEventsClassificationId() {
  const { data, error } = await supabase
    .from('case_document_classifications')
    .select('id, slug, label')
    .eq('is_active', true);
  if (error) throw new Error(error.message || 'Failed to load document categories');
  const rows = data || [];
  const match =
    rows.find((row) => String(row.slug || '').toLowerCase() === 'sequence_of_events')
    || rows.find((row) => String(row.slug || '').toLowerCase() === 'sequence-of-events')
    || rows.find((row) => String(row.slug || '').toLowerCase() === 'application_documents')
    || rows.find((row) => String(row.label || '').trim().toLowerCase() === 'sequence of events');
  return match?.id || null;
}

async function linkEmailThreadToLead(senderEmail, leadId) {
  const sender = normalizeEmail(senderEmail);
  if (!sender || !leadId) return;
  await supabase
    .from('emails')
    .update({ client_id: leadId })
    .ilike('sender_email', sender)
    .eq('direction', 'incoming')
    .is('client_id', null);
  await supabase
    .from('emails')
    .update({ client_id: leadId })
    .eq('direction', 'outgoing')
    .ilike('recipient_list', `%${sender}%`)
    .is('client_id', null);
}

async function existingLeadFileNames(leadNumber) {
  const { data, error } = await supabase
    .from('lead_case_documents')
    .select('file_name')
    .eq('lead_number', leadNumber);
  if (error) return new Set();
  return new Set((data || []).map((row) => String(row.file_name || '').trim().toLowerCase()).filter(Boolean));
}

async function saveAttachmentToLead({ leadId, leadNumber, emailId, attachment }) {
  const classificationId = await resolveSequenceOfEventsClassificationId();
  if (!classificationId) throw new Error('Sequence of Events is not configured in case document categories');
  const downloaded = await emailAttachmentStorage.downloadStoredAttachment(emailId, attachment.id);
  if (!downloaded?.buffer?.length) return null;
  const fileName = downloaded.fileName || attachment.name || 'attachment';
  const destPath = `case-documents/${safePathSegment(leadNumber)}/${CLIENT_HEADER_FOLDER}/${Date.now()}_${safePathSegment(fileName, 160)}`;
  const contentType = downloaded.contentType || attachment.contentType || 'application/octet-stream';
  const { error: uploadError } = await supabase.storage.from(CASE_DOCUMENTS_BUCKET).upload(destPath, downloaded.buffer, {
    contentType,
    upsert: false,
  });
  if (uploadError) throw new Error(uploadError.message || 'Failed to save email attachment to lead documents');

  const { data: inserted, error: insertError } = await supabase
    .from('lead_case_documents')
    .insert({
      lead_number: leadNumber,
      onedrive_subfolder: CLIENT_HEADER_FOLDER,
      onedrive_item_id: `email-intake:${emailId}:${attachment.id}`,
      storage_path: destPath,
      file_name: fileName,
      file_size: downloaded.buffer.length,
      mime_type: contentType,
      classification_id: classificationId,
      uploaded_by: FILED_BY,
      ai_summary_status: 'pending',
      contact_id: null,
    })
    .select('id')
    .single();
  if (insertError) {
    await supabase.storage.from(CASE_DOCUMENTS_BUCKET).remove([destPath]).catch(() => undefined);
    throw new Error(insertError.message || 'Failed to file email attachment on the lead');
  }
  if (inserted?.id) {
    void supabase.functions
      .invoke('case-document-summarize', { body: { documentId: inserted.id } })
      .catch(() => undefined);
  }
  return inserted;
}

async function fileEmailIntakeAttachmentsToLead({ senderEmail, leadId, messages }) {
  if (!leadId || leadId === 'playground') return { saved: 0 };
  const { data: lead, error } = await supabase
    .from('leads')
    .select('id, lead_number')
    .eq('id', leadId)
    .maybeSingle();
  if (error || !lead?.lead_number) return { saved: 0 };

  await linkEmailThreadToLead(senderEmail, leadId);
  const knownNames = await existingLeadFileNames(lead.lead_number);
  let saved = 0;
  for (const row of messages || []) {
    if (String(row?.direction || '') !== 'in' || !row?.id) continue;
    if (!row.message_id) continue;
    const usable = await loadStoredUsableAttachments(row.id, row.message_id);
    for (const attachment of usable) {
      const key = String(attachment.name || '').trim().toLowerCase();
      if (key && knownNames.has(key)) continue;
      try {
        const inserted = await saveAttachmentToLead({
          leadId,
          leadNumber: lead.lead_number,
          emailId: row.id,
          attachment,
        });
        if (inserted) {
          saved += 1;
          if (key) knownNames.add(key);
        }
      } catch (saveError) {
        console.warn('Email intake could not save attachment to the lead:', saveError.message || saveError);
      }
    }
  }
  return { saved, leadNumber: lead.lead_number };
}

module.exports = {
  prepareEmailIntakeAttachments,
  fileEmailIntakeAttachmentsToLead,
  linkEmailThreadToLead,
};
