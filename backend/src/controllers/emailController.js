const graphMailboxSyncService = require('../services/graphMailboxSyncService');
const emailIntakeStore = require('../services/emailIntakeStore');
const { OFFICE_EMAIL } = require('../lib/emailIntakeRelevance');

const emailController = {
  async list(req, res) {
    try {
      const { userId, page, limit } = req.query;
      if (!userId) {
        return res.status(400).json({ success: false, error: 'userId query parameter is required' });
      }
      const data = await graphMailboxSyncService.listEmails(userId, {
        page: Number(page) || 1,
        pageSize: Number(limit) || 25,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      console.error('❌ List emails error:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to list emails' });
    }
  },

  async body(req, res) {
    try {
      const { userId } = req.query;
      const { id } = req.params;
      if (!userId) {
        return res.status(400).json({ success: false, error: 'userId query parameter is required' });
      }
      const { body, attachments } = await graphMailboxSyncService.getEmailBody(userId, id);
      res.status(200).json({ success: true, body, attachments: attachments || [] });
    } catch (error) {
      const message = error.message || 'Failed to load email body';
      const expectedMiss =
        error.statusCode === 404 ||
        /Email not found|not available from the connected mailbox|InvalidMailboxItemId|ErrorItemNotFound|Mailbox is not connected|does not belong/i.test(
          message,
        );
      const status = error.statusCode || (expectedMiss ? 404 : 500);
      if (status >= 500) {
        console.error('❌ Get body error:', error);
      } else {
        console.warn('⚠️  Get body unavailable:', String(message).slice(0, 180));
      }
      res.status(status).json({ success: false, error: message });
    }
  },

  async backfillAttachments(req, res) {
    try {
      const { userId, emailIds } = req.body || {};
      if (!userId) {
        return res.status(400).json({ success: false, error: 'userId is required' });
      }
      const data = await graphMailboxSyncService.persistExistingEmailAttachments(userId, emailIds);
      res.status(200).json({ success: true, data });
    } catch (error) {
      console.error('❌ Backfill attachments error:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to backfill attachments' });
    }
  },

  async downloadAttachment(req, res) {
    try {
      const { userId } = req.query;
      const { id, attachmentId } = req.params;
      if (!userId) {
        return res.status(400).json({ success: false, error: 'userId query parameter is required' });
      }
      const attachment = await graphMailboxSyncService.downloadAttachment(userId, id, attachmentId);
      res.setHeader('Content-Type', attachment.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${attachment.fileName}"`);
      res.send(attachment.buffer);
    } catch (error) {
      console.error('❌ Download attachment error:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to download attachment' });
    }
  },

  async toggleThread(req, res) {
    try {
      const { userId, track } = req.body;
      const { conversationId } = req.params;
      if (!userId || !conversationId) {
        return res.status(400).json({ success: false, error: 'userId and conversationId are required' });
      }
      await graphMailboxSyncService.toggleThreadTracking(userId, conversationId, Boolean(track));
      res.status(200).json({ success: true });
    } catch (error) {
      console.error('❌ Toggle tracked thread error:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to update tracking' });
    }
  },

  async send(req, res) {
    try {
      const { userId, ...message } = req.body || {};
      if (!userId) {
        return res.status(400).json({ success: false, error: 'userId is required' });
      }

      let sendUserId = userId;
      if (String(message.sendAsMailbox || '').trim().toLowerCase() === OFFICE_EMAIL) {
        const officeUserId = await emailIntakeStore.resolveOfficeMailboxUserId();
        if (officeUserId) sendUserId = officeUserId;
      }

      const result = await graphMailboxSyncService.sendEmail(sendUserId, message);
      const context = message.context || {};
      if (context.clientId || context.contactEmail) {
        const { stopIntakeForLead } = require('../services/whatsappIntakeEmployeeGuard');
        stopIntakeForLead({
          leadId: context.clientId || null,
          email: context.contactEmail || null,
        }).catch((error) => {
          console.warn('Intake stop after employee email failed:', error.message || error);
        });
      }
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      console.error('❌ Send email error:', error);
      // Return 401 for expired refresh tokens so frontend can prompt for reconnection
      const statusCode = error.message?.includes('expired') || error.message?.includes('reconnect') ? 401 : 500;
      res.status(statusCode).json({ success: false, error: error.message || 'Failed to send email' });
    }
  },

  async record(req, res) {
    try {
      const record = req.body || {};
      if (!record.message_id) {
        return res.status(400).json({ success: false, error: 'message_id is required' });
      }
      const data = await graphMailboxSyncService.persistOutgoingEmailRow(record);
      res.status(200).json({ success: true, data });
    } catch (error) {
      console.error('❌ Record email error:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to record email' });
    }
  },

  async listOffers(req, res) {
    try {
      const clientId = req.query.clientId || null;
      const legacyId = req.query.legacyId || null;
      if (!clientId && !legacyId) {
        return res.status(400).json({ success: false, error: 'clientId or legacyId is required' });
      }
      const data = await graphMailboxSyncService.listPriceOfferEmails({ clientId, legacyId });
      res.status(200).json({ success: true, data });
    } catch (error) {
      console.error('❌ List offer emails error:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to list offer emails' });
    }
  },
};

module.exports = emailController;


