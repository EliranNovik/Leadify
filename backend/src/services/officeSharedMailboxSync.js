const graphAuthService = require('./graphAuthService');
const graphMailboxSyncService = require('./graphMailboxSyncService');
const store = require('./emailIntakeStore');
const { OFFICE_EMAIL } = require('../lib/emailIntakeRelevance');

const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0';
const MESSAGE_SELECT =
  'id,subject,from,toRecipients,ccRecipients,conversationId,bodyPreview,receivedDateTime,sentDateTime,isRead,hasAttachments,internetMessageId,parentFolderId';

async function fetchFolderMessages(accessToken, folder, top = 30) {
  const url = `${GRAPH_BASE_URL}/users/${encodeURIComponent(OFFICE_EMAIL)}/mailFolders('${folder}')/messages?$orderby=receivedDateTime desc&$select=${MESSAGE_SELECT}&$top=${top}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Office mailbox ${folder} read failed: ${errorText}`);
  }
  const json = await response.json();
  return Array.isArray(json.value) ? json.value : [];
}

async function syncOfficeSharedMailbox() {
  const config = await store.loadConfig();
  const userId = await store.resolveOfficeMailboxUserId(config);
  if (!userId) return { synced: false, reason: 'no_delegate' };

  const { accessToken } = await graphAuthService.getAccessTokenForUser(userId);
  if (!accessToken) return { synced: false, reason: 'no_token' };

  const [inbox, sent] = await Promise.all([
    fetchFolderMessages(accessToken, 'Inbox', 40),
    fetchFolderMessages(accessToken, 'SentItems', 20),
  ]);
  const messages = [...inbox, ...sent];
  if (!messages.length) return { synced: true, inserted: 0 };

  const result = await graphMailboxSyncService.persistMessages(userId, OFFICE_EMAIL, messages, accessToken, {
    skipFullBodies: false,
  });
  return { synced: true, inserted: result?.inserted || 0, processed: messages.length };
}

module.exports = {
  syncOfficeSharedMailbox,
};
