import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TextAlign } from '@tiptap/extension-text-align';
import { Highlight } from '@tiptap/extension-highlight';
import { Color } from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import { FontFamily } from '@tiptap/extension-font-family';
import { FontSize } from '@tiptap/extension-font-size';
import { generateJSON } from '@tiptap/html';
import { CheckIcon, ArrowLeftIcon, ChevronDownIcon, ChevronUpIcon, PrinterIcon, ArrowDownTrayIcon, XMarkIcon, Cog6ToothIcon, ShareIcon, PencilIcon, CalendarIcon, ArrowPathIcon, TrashIcon, PhoneIcon, EnvelopeIcon, UserIcon, TagIcon, DocumentTextIcon, SparklesIcon, ChatBubbleLeftRightIcon, ArrowUturnLeftIcon, ArrowUturnRightIcon, Bars3BottomLeftIcon, Bars3BottomRightIcon, ComputerDesktopIcon, PaperAirplaneIcon, CheckCircleIcon, XCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import {
  fetchLeadMeetingSummaries,
  formatMeetingSummariesForAi,
  improveContractWithMeetingSummaries,
  sendContractAiChatMessage,
  checkFeeAgreementPolicy,
  aiTextToTiptapDoc,
  tiptapJsonToAiText,
  applyContractAiEditResult,
  prefetchContractAiContext,
} from '../lib/contractImprovementApi';
import {
  FEE_AGREEMENT_PRINCIPLES,
  feeAgreementInsertPrompt,
  proveFeeAgreementQuotes,
  displayContractExcerpt,
  isContractQualityPolicy,
  type FeeAgreementProof,
} from '../lib/feeAgreementPolicy';
import { loadContractAiContext, type ContractAiPolicy } from '../lib/contractAiDirectives';
import { formatAiChangeReviewContent } from '../lib/aiChangeReview';
import {
  clearAllJumpHighlights,
  findNormalizedTextRanges,
  highlightExcerptInEditor,
  setJumpHighlightsInEditor,
  type EditorTextRange,
} from '../lib/tiptapFindHighlight';
import { JumpHighlightExtension } from '../lib/tiptapJumpHighlightExtension';
import { sanitizeTiptapDoc } from '../lib/sanitizeTiptapDoc';
import { extractAiBodyHighlights } from '../lib/aiChangeReview';
import { getPricePerApplicant } from '../lib/contractPricing';
import SignaturePad from 'react-signature-canvas';
// Import Heroicons for plus/minus
import { PlusIcon, MinusIcon } from '@heroicons/react/24/solid';
// @ts-ignore - html2pdf.js doesn't have TypeScript definitions
import html2pdf from 'html2pdf.js';
import { getMailboxLoginUrl } from '../lib/mailboxApi';
import {
  ensureContractPublicUrl,
  sendContractViaTemplates,
} from '../lib/contractSend';
import { canUseNativeWebShare, shareOrCopyUrl } from '../lib/webShare';
import ContractDetailsAndPricingModal from './ContractDetailsAndPricingModal';
import ContractAiReviewPanel, { type ContractAiReviewMessage } from './ContractAiReviewPanel';
import CallOptionsModal from './CallOptionsModal';
import DisplayOnKioskModal from './kiosk/DisplayOnKioskModal';
import ContractSendDrawer from './ContractSendDrawer';
import { fetchLeadContacts } from '../lib/contactHelpers';
import type { ContactInfo } from '../lib/contactHelpers';
import { fetchEmployeeProfileById } from '../lib/fetchEmployeeProfile';
import {
  fetchRecruitmentUserById,
  recruitmentUserDisplayName,
} from '../lib/recruitmentDigitalContracts';
import {
  cloneContractContent,
  ensurePerEntityContractContentSnapshot,
} from '../lib/contractContentSnapshot';

function unwrapTemplateRelation(raw: any): any | null {
  if (!raw) return null;
  return Array.isArray(raw) ? raw[0] || null : raw;
}

/** Prefer per-contract body; fall back to template only when no instance content yet. */
function resolveContractBodyContent(contract: any, template: any): any {
  return contract?.custom_content || template?.content || null;
}

/**
 * TipTap text nodes store plain text. HTML injected as a string is shown literally
 * (e.g. after a template change). Restore tokens so renderTiptapContent can draw fields.
 */
function restoreFieldPlaceholderTokens(text: string): string {
  if (!text) return text;
  return text
    .replace(/&lt;span class="text-field-placeholder"&gt;\[Text Field\]&lt;\/span&gt;/g, '{{text}}')
    .replace(/&lt;span class="signature-placeholder"&gt;&lt;\/span&gt;/g, '{{signature}}')
    .replace(/<span[^>]*class="text-field-placeholder"[^>]*>[\s\S]*?<\/span>/g, '{{text}}')
    .replace(/<span[^>]*class="signature-placeholder"[^>]*>[\s\S]*?<\/span>/g, '{{signature}}');
}

function fillAllPlaceholders(text: string, customPricing: any, client: any, contract?: any) {
  if (!text) return text;
  let result = text;
  if (customPricing) {
    result = result.replace(/{{applicant_count}}/g, customPricing.applicant_count?.toString() || '');
    result = result.replace(/{{total_amount}}/g, customPricing.total_amount?.toLocaleString() || '');
    result = result.replace(/{{final_amount}}/g, customPricing.final_amount?.toLocaleString() || '');

    // Handle discount placeholders - only show if there's an actual discount
    const discountPercentage = Number(customPricing.discount_percentage) || 0;
    const discountAmount = Number(customPricing.discount_amount) || 0;

    if (discountPercentage > 0 && discountAmount > 0) {
      // Only replace discount placeholders if there's an actual discount
      result = result.replace(/{{discount_percentage}}/g, discountPercentage.toString());
      result = result.replace(/{{discount_amount}}/g, discountAmount.toLocaleString());
    } else {
      // Remove lines that contain discount information when there's no discount
      result = result.replace(/.*discount.*total.*%.*/gi, ''); // Remove lines mentioning discount
      result = result.replace(/.*The client receives a discount.*/gi, ''); // Remove specific discount text
      result = result.replace(/.*{{discount_percentage}}.*/g, ''); // Remove lines with discount percentage placeholder
      result = result.replace(/.*{{discount_amount}}.*/g, ''); // Remove lines with discount amount placeholder
    }

    result = result.replace(/{{currency}}/g, customPricing.currency || '');

    // Handle payment plan placeholders
    if (customPricing.payment_plan && Array.isArray(customPricing.payment_plan)) {
      customPricing.payment_plan.forEach((row: any, index: number) => {
        const placeholder = `{{payment_${index + 1}_percent}}`;
        const valuePlaceholder = `{{payment_${index + 1}_value}}`;
        const duePlaceholder = `{{payment_${index + 1}_due}}`;

        // Handle the new value format "value + VAT" or just "value"
        let displayValue = '0';
        if (row.value) {
          if (typeof row.value === 'string' && row.value.includes('+')) {
            // Parse "value + VAT" format
            const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
            const totalValue = parts.reduce((sum: number, part: number) => sum + part, 0);
            displayValue = totalValue.toLocaleString();
          } else {
            // Handle numeric value or simple string
            const numValue = parseFloat(row.value) || 0;
            displayValue = numValue.toLocaleString();
          }
        }

        result = result.replace(new RegExp(placeholder, 'g'), row.percent?.toString() || '0');
        result = result.replace(new RegExp(valuePlaceholder, 'g'), `${customPricing.currency} ${displayValue}`);
        result = result.replace(new RegExp(duePlaceholder, 'g'), row.payment_order || row.label || '');
      });
    }

    // Handle payment plan row placeholders
    if (result && result.includes('{{payment_plan_row}}') && customPricing && customPricing.payment_plan) {
      // Handle specific payment plan row placeholders like {{payment_1_row}}, {{payment_2_row}}, etc.
      customPricing.payment_plan.forEach((row: any, index: number) => {
        const specificPlaceholder = `{{payment_${index + 1}_row}}`;
        if (result.includes(specificPlaceholder)) {
          // Handle the new value format "value + VAT" or just "value"
          let displayValue = '0';
          if (row.value) {
            if (typeof row.value === 'string' && row.value.includes('+')) {
              // Parse "value + VAT" format
              const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
              const totalValue = parts.reduce((sum: number, part: number) => sum + part, 0);
              displayValue = totalValue.toLocaleString();
            } else {
              // Handle numeric value or simple string
              const numValue = parseFloat(row.value) || 0;
              displayValue = numValue.toLocaleString();
            }
          }
          result = result.replace(new RegExp(specificPlaceholder, 'g'), `${row.percent}% = ${customPricing.currency} ${displayValue}`);
        }
      });

      // Also handle generic {{payment_plan_row}} placeholders (sequential replacement)
      let rowIndex = 0;
      result = result.replace(/\{\{payment_plan_row\}\}/g, (match: string) => {
        const row = customPricing.payment_plan[rowIndex];
        rowIndex++;
        if (row) {
          // Use the exact same value format as shown in the payment plan panel
          let displayValue = '0';
          if (row.value) {
            if (typeof row.value === 'string' && row.value.includes('+')) {
              // Keep the "value + VAT" format exactly as it appears in the panel
              displayValue = row.value;
            } else {
              // Handle numeric value or simple string
              const numValue = parseFloat(row.value) || 0;
              displayValue = numValue.toString();
            }
          }
          return `${row.percent}% = ${customPricing.currency} ${displayValue}`;
        }
        return '';
      });
    }

    // Handle pricing tiers
    if (customPricing.pricing_tiers) {
      const currency = customPricing.currency || 'USD';

      // Get all available tiers in order
      const tierOrder = ['1', '2', '3', '4-7', '8-9', '10-15', '16+'];
      const availableTiers = tierOrder.filter(key =>
        customPricing.pricing_tiers[key] !== undefined &&
        customPricing.pricing_tiers[key] !== null &&
        customPricing.pricing_tiers[key] !== 0
      );

      let currentTierIndex = 0;

      // Handle {{price_per_applicant}} placeholders with sequential fallback
      while (result.includes('{{price_per_applicant}}')) {
        const placeholderIndex = result.indexOf('{{price_per_applicant}}');
        const contextBefore = result.substring(Math.max(0, placeholderIndex - 200), placeholderIndex);

        let tierKey: string | null = null;
        const recentContext = contextBefore.substring(Math.max(0, contextBefore.length - 80));

        // Check for tier patterns - support both English and Hebrew
        if (/16\s*\+\s*applicant|16\s+or\s+more\s+applicant/i.test(recentContext) ||
          /16\+?\s*מבקש|מעל\s*16|מ-?16\s*ומעלה/i.test(recentContext)) {
          tierKey = '16+';
        } else if (/10\s*[-–]\s*15\s+applicant/i.test(recentContext) ||
          /10\s*[-–]\s*15\s*מבקש/i.test(recentContext)) {
          tierKey = '10-15';
        } else if (/8\s*[-–]\s*9\s+applicant/i.test(recentContext) ||
          /8\s*[-–]\s*9\s*מבקש/i.test(recentContext)) {
          tierKey = '8-9';
        } else if (/4\s*[-–]\s*7\s+applicant/i.test(recentContext) ||
          /4\s*[-–]\s*7\s*מבקש/i.test(recentContext)) {
          tierKey = '4-7';
        } else if (/\b3\s+applicant/i.test(recentContext) ||
          /\b3\s*מבקש/i.test(recentContext)) {
          tierKey = '3';
        } else if (/\b2\s+applicant/i.test(recentContext) ||
          /\b2\s*מבקש|שני\s*מבקש/i.test(recentContext)) {
          tierKey = '2';
        } else if (/\b1\s+applicant|one\s+applicant/i.test(recentContext) ||
          /\b1\s*מבקש|מבקש\s*אחד|לכל\s*מבקש/i.test(recentContext)) {
          tierKey = '1';
        }

        // Sequential fallback if no match
        if (!tierKey && currentTierIndex < availableTiers.length) {
          tierKey = availableTiers[currentTierIndex];
          currentTierIndex++;
        }

        if (tierKey && customPricing.pricing_tiers[tierKey] !== undefined) {
          result = result.replace('{{price_per_applicant}}', `${currency} ${(customPricing.pricing_tiers[tierKey] || 0).toLocaleString()}`);
        } else {
          result = result.replace('{{price_per_applicant}}', `${currency} 0`);
        }
      }

      // Also handle specific tier placeholders like {{price_1}}, {{price_2}}, etc.
      tierOrder.forEach(tierKey => {
        if (customPricing.pricing_tiers[tierKey] !== undefined) {
          const placeholder = `{{price_${tierKey}}}`;
          result = result.replace(new RegExp(placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), `${currency} ${(customPricing.pricing_tiers[tierKey] || 0).toLocaleString()}`);
        }
      });
    }
  }

  // Use contact information if available, otherwise fall back to client
  if (contract && contract.contact_name) {
    result = result.replace(/{{client_name}}/g, contract.contact_name || '');
    result = result.replace(/{{client_phone}}/g, contract.contact_phone || contract.contact_mobile || '');
    result = result.replace(/{{client_email}}/g, contract.contact_email || '');
  } else if (client) {
    result = result.replace(/{{client_name}}/g, client.name || '');
    result = result.replace(/{{client_phone}}/g, client.phone || client.mobile || '');
    result = result.replace(/{{client_email}}/g, client.email || '');
  }

  // Don't replace {{date}} or {{date:ID}} - let renderTiptapContent handle them as date pickers
  // They will only be replaced with formatted text after the contract is signed
  return result;
}

// Function to fill placeholders in TipTap content structure (preserves {{text}} and {{signature}})
function fillPlaceholdersInTiptapContent(content: any, customPricing: any, client: any, contract?: any, _editing?: boolean, globalRowIndex?: { current: number }): any {
  if (!content) return content;

  if (Array.isArray(content)) {
    const processedArray = content.map(item => fillPlaceholdersInTiptapContent(item, customPricing, client, contract, _editing, globalRowIndex));
    // Filter out undefined values and empty text nodes
    return processedArray.filter(item => {
      if (item === undefined || item === null) return false;
      if (item.type === 'text') {
        // Keep spaces and newline-only nodes so edit-mode line breaks survive.
        return typeof item.text === 'string' && item.text.length > 0;
      }
      return true;
    });
  }

  if (content.type === 'text' && content.text) {
    // Fill all placeholders except {{text}} and {{signature}} (preserve those for interactive elements)
    let text = restoreFieldPlaceholderTokens(content.text);

    // Apply all the same placeholder replacements as fillAllPlaceholders but skip {{text}} and {{signature}}
    if (customPricing) {
      text = text.replace(/{{applicant_count}}/g, customPricing.applicant_count?.toString() || '');
      text = text.replace(/{{total_amount}}/g, customPricing.total_amount?.toLocaleString() || '');
      text = text.replace(/{{final_amount}}/g, customPricing.final_amount?.toLocaleString() || '');

      // Handle discount placeholders
      const discountPercentage = Number(customPricing.discount_percentage) || 0;
      const discountAmount = Number(customPricing.discount_amount) || 0;

      if (discountPercentage > 0 && discountAmount > 0) {
        text = text.replace(/{{discount_percentage}}/g, discountPercentage.toString());
        text = text.replace(/{{discount_amount}}/g, discountAmount.toLocaleString());
      } else {
        text = text.replace(/.*discount.*total.*%.*/gi, '');
        text = text.replace(/.*The client receives a discount.*/gi, '');
        text = text.replace(/.*{{discount_percentage}}.*/g, '');
        text = text.replace(/.*{{discount_amount}}.*/g, '');
      }

      text = text.replace(/{{currency}}/g, customPricing.currency || '');

      // Handle payment plan placeholders
      if (customPricing.payment_plan && Array.isArray(customPricing.payment_plan)) {
        customPricing.payment_plan.forEach((row: any, index: number) => {
          const placeholder = `{{payment_${index + 1}_percent}}`;
          const valuePlaceholder = `{{payment_${index + 1}_value}}`;
          const duePlaceholder = `{{payment_${index + 1}_due}}`;

          // Handle the new value format "value + VAT" or just "value"
          let displayValue = '0';
          if (row.value) {
            if (typeof row.value === 'string' && row.value.includes('+')) {
              // Parse "value + VAT" format
              const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
              const totalValue = parts.reduce((sum: number, part: number) => sum + part, 0);
              displayValue = totalValue.toLocaleString();
            } else {
              // Handle numeric value or simple string
              const numValue = parseFloat(row.value) || 0;
              displayValue = numValue.toLocaleString();
            }
          }

          text = text.replace(new RegExp(placeholder, 'g'), row.percent?.toString() || '0');
          text = text.replace(new RegExp(valuePlaceholder, 'g'), `${customPricing.currency} ${displayValue}`);
          text = text.replace(new RegExp(duePlaceholder, 'g'), row.payment_order || row.label || '');
        });
      }

      // Handle payment plan row placeholders
      if (text && text.includes('{{payment_plan_row}}') && customPricing && customPricing.payment_plan) {
        // Handle specific payment plan row placeholders like {{payment_1_row}}, {{payment_2_row}}, etc.
        customPricing.payment_plan.forEach((row: any, index: number) => {
          const specificPlaceholder = `{{payment_${index + 1}_row}}`;
          if (text.includes(specificPlaceholder)) {
            // Handle the new value format "value + VAT" or just "value"
            let displayValue = '0';
            if (row.value) {
              if (typeof row.value === 'string' && row.value.includes('+')) {
                // Parse "value + VAT" format
                const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
                const totalValue = parts.reduce((sum: number, part: number) => sum + part, 0);
                displayValue = totalValue.toLocaleString();
              } else {
                // Handle numeric value or simple string
                const numValue = parseFloat(row.value) || 0;
                displayValue = numValue.toLocaleString();
              }
            }
            text = text.replace(new RegExp(specificPlaceholder, 'g'), `${row.percent}% = ${customPricing.currency} ${displayValue}`);
          }
        });

        // Also handle generic {{payment_plan_row}} placeholders (sequential replacement)
        // For readonly/editor mode, we need to replace these placeholders as text
        // For rendering mode, renderTiptapContent will handle them as React components
        if (!globalRowIndex) globalRowIndex = { current: 0 };
        // Replace {{payment_plan_row}} placeholders sequentially
        const placeholderMatches = text.match(/\{\{payment_plan_row\}\}/g);
        if (placeholderMatches) {
          console.log(`🔄 Found ${placeholderMatches.length} {{payment_plan_row}} placeholder(s), payment plan has ${customPricing.payment_plan.length} row(s)`);
        }
        text = text.replace(/\{\{payment_plan_row\}\}/g, (match: string) => {
          const rowIndex = globalRowIndex!.current;
          const row = customPricing.payment_plan[rowIndex];
          console.log(`🔄 Replacing {{payment_plan_row}} #${rowIndex + 1} with row:`, row);
          globalRowIndex!.current++;
          if (row) {
            // Use the exact same value format as shown in the payment plan panel
            let displayValueStr = '0';
            if (row.value) {
              if (typeof row.value === 'string' && row.value.includes('+')) {
                // Keep the "value + VAT" format exactly as it appears in the panel
                displayValueStr = row.value;
              } else {
                // Handle numeric value or simple string
                const numValue = parseFloat(row.value) || 0;
                displayValueStr = numValue.toString();
              }
            }
            const replacement = `${row.percent}% = ${customPricing.currency} ${displayValueStr}`;
            console.log(`✅ Replaced with: ${replacement}`);
            return replacement;
          }
          console.warn(`⚠️ No payment plan row at index ${rowIndex}`);
          return '';
        });
      }

      // Handle pricing tiers
      if (customPricing.pricing_tiers) {
        const currency = customPricing.currency || 'USD';

        // Get all available tiers in order
        const tierOrder = ['1', '2', '3', '4-7', '8-9', '10-15', '16+'];
        const availableTiers = tierOrder.filter(key =>
          customPricing.pricing_tiers[key] !== undefined &&
          customPricing.pricing_tiers[key] !== null &&
          customPricing.pricing_tiers[key] !== 0
        );

        let currentTierIndex = 0;

        // Find each {{price_per_applicant}} placeholder and replace it based on context
        // Look backwards from the placeholder to find the tier number
        while (text.includes('{{price_per_applicant}}')) {
          const placeholderIndex = text.indexOf('{{price_per_applicant}}');

          // Get context before the placeholder - look at more text to catch tier labels
          const contextBefore = text.substring(Math.max(0, placeholderIndex - 200), placeholderIndex);

          let tierKey: string | null = null;

          // Check for tier patterns in order of specificity (most specific first)
          // Support both English and Hebrew patterns

          // 16+ patterns (English and Hebrew)
          if (/16\s*\+\s*applicant|16\s+or\s+more\s+applicant|16\s+applicant.*or\s+more/i.test(contextBefore) ||
            /16\+?\s*מבקש|מעל\s*16|מ-?16\s*ומעלה/i.test(contextBefore)) {
            tierKey = '16+';
          }
          // 10-15 patterns
          else if (/10\s*[-–]\s*15\s+applicant/i.test(contextBefore) ||
            /10\s*[-–]\s*15\s*מבקש/i.test(contextBefore)) {
            tierKey = '10-15';
          }
          // 8-9 patterns
          else if (/8\s*[-–]\s*9\s+applicant/i.test(contextBefore) ||
            /8\s*[-–]\s*9\s*מבקש/i.test(contextBefore)) {
            tierKey = '8-9';
          }
          // 4-7 patterns
          else if (/4\s*[-–]\s*7\s+applicant/i.test(contextBefore) ||
            /4\s*[-–]\s*7\s*מבקש/i.test(contextBefore)) {
            tierKey = '4-7';
          }
          // 3 applicants
          else if (/\b3\s+applicant/i.test(contextBefore) ||
            /\b3\s*מבקש/i.test(contextBefore)) {
            tierKey = '3';
          }
          // 2 applicants
          else if (/\b2\s+applicant/i.test(contextBefore) ||
            /\b2\s*מבקש|שני\s*מבקש/i.test(contextBefore)) {
            tierKey = '2';
          }
          // 1 applicant - including "לכל מבקש" (for each applicant)
          else if (/\b1\s+applicant|one\s+applicant|For\s+one\s+applicant/i.test(contextBefore) ||
            /\b1\s*מבקש|מבקש\s*אחד|לכל\s*מבקש/i.test(contextBefore)) {
            tierKey = '1';
          }

          // If no specific tier matched, use sequential replacement from available tiers
          if (!tierKey && currentTierIndex < availableTiers.length) {
            tierKey = availableTiers[currentTierIndex];
            console.log(`📝 Using sequential tier: ${tierKey} (index ${currentTierIndex} of ${availableTiers.length})`);
            currentTierIndex++;
          }

          if (tierKey && customPricing.pricing_tiers[tierKey] !== undefined) {
            const price = (customPricing.pricing_tiers[tierKey] || 0).toLocaleString();
            const replacement = `${currency} ${price}`;
            text = text.replace('{{price_per_applicant}}', replacement);
            console.log(`✅ fillPlaceholdersInTiptapContent: Replaced {{price_per_applicant}} for tier ${tierKey} with ${replacement}`);
          } else {
            // If no tier matched, use 0
            const recentContext = contextBefore.substring(contextBefore.length - 80);
            console.warn('⚠️ fillPlaceholdersInTiptapContent: Could not determine tier for {{price_per_applicant}}. Recent context:', recentContext);
            text = text.replace('{{price_per_applicant}}', `${currency} 0`);
          }
        }

        // Also handle specific tier placeholders like {{price_1}}, {{price_2}}, etc.
        Object.keys(customPricing.pricing_tiers).forEach(tierKey => {
          const placeholder = `{{price_${tierKey}}}`;
          if (text.includes(placeholder)) {
            const price = (customPricing.pricing_tiers[tierKey] || 0).toLocaleString();
            text = text.replace(new RegExp(placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), `${currency} ${price}`);
          }
        });
      }
    }

    // Handle client information
    if (contract && contract.contact_name) {
      text = text.replace(/{{client_name}}/g, contract.contact_name || '');
      text = text.replace(/{{client_phone}}/g, contract.contact_phone || contract.contact_mobile || '');
      text = text.replace(/{{client_email}}/g, contract.contact_email || '');
    } else if (client) {
      text = text.replace(/{{client_name}}/g, client.name || '');
      text = text.replace(/{{client_phone}}/g, client.phone || client.mobile || '');
      text = text.replace(/{{client_email}}/g, client.email || '');
    }

    // Don't replace {{date}}, {{text}}, or {{signature}} — renderTiptapContent draws those as fields.
    // Never inject HTML into TipTap text nodes; it is escaped and shown as raw markup.

    // Drop only truly empty text. Spaces and newline-only nodes are line breaks.
    if (text == null || text === '') {
      return undefined;
    }

    return { ...content, text };
  }

  if (content.content) {
    const processedContent = fillPlaceholdersInTiptapContent(content.content, customPricing, client, contract, _editing, globalRowIndex);
    // Filter out undefined/null values (empty text nodes)
    if (Array.isArray(processedContent)) {
      const filteredContent = processedContent.filter(item => item !== undefined && item !== null);
      return { ...content, content: filteredContent };
    }
    return { ...content, content: processedContent };
  }

  return content;
}

// Helper function to clean up TipTap content and remove empty nodes
function cleanTiptapContent(content: any): any {
  if (!content) return content;

  if (Array.isArray(content)) {
    const cleanedArray = content.map(item => cleanTiptapContent(item));
    return cleanedArray.filter(item => {
      if (item === undefined || item === null) return false;
      if (item.type === 'text') {
        // Keep spaces and newline-only nodes so edit-mode line breaks survive.
        return typeof item.text === 'string' && item.text.length > 0;
      }
      // Always preserve paragraphs - even empty ones represent line breaks
      if (item.type === 'paragraph') {
        return true; // Keep all paragraphs, they represent line breaks
      }
      return true;
    });
  }

  if (content.type === 'text') {
    if (typeof content.text !== 'string' || content.text.length === 0) {
      return null;
    }
    return content;
  }

  if (content.content) {
    const cleanedContent = cleanTiptapContent(content.content);
    if (Array.isArray(cleanedContent)) {
      const filteredContent = cleanedContent.filter(item => item !== null);
      // Don't remove doc if it has paragraphs (even empty ones)
      if (filteredContent.length === 0 && content.type !== 'doc') {
        return null;
      }
      const cleaned = { ...content, content: filteredContent };
      return content.type === 'doc' ? sanitizeTiptapDoc(cleaned) : cleaned;
    }
    return { ...content, content: cleanedContent };
  }

  return content.type === 'doc' ? sanitizeTiptapDoc(content) : content;
}

// Editor extensions for HTML to TipTap JSON conversion
const editorExtensionsForConversion = [
  StarterKit,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Highlight.configure({ multicolor: true }),
  Color,
  TextStyle,
  FontFamily,
  FontSize,
];

// Helper function to validate and normalize TipTap content
function normalizeTiptapContent(content: any): any {
  console.log('🔍 normalizeTiptapContent called with:', content);
  console.log('🔍 Content type:', typeof content);
  console.log('🔍 Is array:', Array.isArray(content));
  if (content && typeof content === 'object') {
    console.log('🔍 Content keys:', Object.keys(content));
    console.log('🔍 Has html:', 'html' in content);
    console.log('🔍 Has delta:', 'delta' in content);
    console.log('🔍 Has type:', 'type' in content);
    console.log('🔍 Type value:', content.type);
  }

  // If content is null or undefined, return empty doc
  if (!content) {
    console.log('⚠️ Content is null/undefined, returning empty doc');
    return { type: 'doc', content: [] };
  }

  // If content is a string, try to parse it as JSON
  if (typeof content === 'string') {
    try {
      const parsed = JSON.parse(content);
      console.log('✅ Parsed string content to JSON:', parsed);
      content = parsed;
    } catch (e) {
      console.log('⚠️ Content is a string but not JSON, treating as HTML');
      // Try to convert HTML string to TipTap JSON
      try {
        const converted = generateJSON(content, editorExtensionsForConversion);
        console.log('✅ Successfully converted HTML string to TipTap JSON');
        return converted;
      } catch (conversionError) {
        console.error('❌ Failed to convert HTML string to TipTap JSON:', conversionError);
        return { type: 'doc', content: [] };
      }
    }
  }

  // Check if content has html/delta properties (Quill format - convert HTML to TipTap JSON)
  if (content && typeof content === 'object' && ('html' in content || 'delta' in content)) {
    console.log('🔧 Detected html/delta format, converting HTML to TipTap JSON...');
    const htmlContent = content.html;

    if (htmlContent && typeof htmlContent === 'string') {
      try {
        const converted = generateJSON(htmlContent, editorExtensionsForConversion);
        console.log('✅ Successfully converted HTML to TipTap JSON');
        console.log('🔍 Converted structure:', {
          type: converted?.type,
          hasContent: !!converted?.content,
          contentLength: converted?.content?.length || 0
        });
        return converted;
      } catch (conversionError) {
        console.error('❌ Failed to convert HTML to TipTap JSON:', conversionError);
        console.error('❌ HTML content (first 500 chars):', htmlContent.substring(0, 500));
        return { type: 'doc', content: [] };
      }
    } else {
      console.error('❌ Content has html/delta but html is not a string:', typeof htmlContent);
      return { type: 'doc', content: [] };
    }
  }

  // Check if content is a valid TipTap JSON structure (should have type: 'doc' at root)
  if (content && typeof content === 'object' && content.type === 'doc') {
    // Validate that it has a content array
    if (Array.isArray(content.content)) {
      console.log('✅ Valid TipTap JSON structure detected with content array');
      return sanitizeTiptapDoc(content);
    } else {
      console.warn('⚠️ TipTap doc structure but no content array, adding empty array');
      return sanitizeTiptapDoc({ type: 'doc', content: content.content || [] });
    }
  }

  // If content is an object but not a valid TipTap doc, try to wrap it
  if (content && typeof content === 'object') {
    // Check if it's already an array (might be content array directly)
    if (Array.isArray(content)) {
      console.log('⚠️ Content is an array, wrapping in doc');
      return sanitizeTiptapDoc({ type: 'doc', content });
    }

    // Check if it looks like it might be a single node (has type property)
    if (content.type && content.content !== undefined) {
      // It might be a node, wrap it in a doc
      console.log('⚠️ Content looks like a single node, wrapping in doc');
      return sanitizeTiptapDoc({ type: 'doc', content: [content] });
    }

    // Check if it has a content property that's an array
    if (content.content && Array.isArray(content.content)) {
      console.log('⚠️ Content has content array but no type:doc, wrapping in doc');
      return sanitizeTiptapDoc({ type: 'doc', content: content.content });
    }

    console.error('❌ Unknown content structure - cannot normalize');
    console.error('❌ Content:', JSON.stringify(content, null, 2).substring(0, 500));
    return { type: 'doc', content: [] };
  }

  // Fallback: return empty doc
  console.error('❌ Could not normalize content - unsupported type or structure');
  console.error('❌ Content:', content);
  return { type: 'doc', content: [] };
}

function preprocessTemplatePlaceholders(content: any): any {
  console.log('🔧 preprocessTemplatePlaceholders called with:', content);

  // First normalize the content to ensure it's valid TipTap JSON
  const normalizedContent = normalizeTiptapContent(content);

  let textId = 1;
  let signatureId = 1;

  function processContent(content: any): any {
    if (!content) return content;
    if (Array.isArray(content)) {
      return content.map(processContent);
    }
    if (content.type === 'text' && content.text) {
      console.log('🔧 Processing text node:', content.text);
      let newText = restoreFieldPlaceholderTokens(content.text)
        .replace(/\{\{text\}\}/g, () => `{{text:text-${textId++}}}`)
        .replace(/\{\{signature\}\}/g, () => `{{signature:signature-${signatureId++}}}`);
      console.log('🔧 Processed text node:', newText);
      return { ...content, text: newText };
    }
    if (content.content) {
      return { ...content, content: processContent(content.content) };
    }
    return content;
  }

  const result = processContent(normalizedContent);
  console.log('🔧 preprocessTemplatePlaceholders result:', result);
  return result;
}

// Function to convert template content to preserve line breaks
function convertTemplateToLineBreaks(content: any): any {
  if (!content) return content;
  if (Array.isArray(content)) {
    return content.map(convertTemplateToLineBreaks);
  }

  // If this is a paragraph with multiple text nodes, combine them with line breaks
  if (content.type === 'paragraph' && content.content && content.content.length > 1) {
    const textNodes = content.content.filter((node: any) => node.type === 'text');
    if (textNodes.length > 1) {
      // Combine all text nodes with line breaks
      const combinedText = textNodes.map((node: any) => node.text).join('\n');
      return {
        ...content,
        content: [{ type: 'text', text: combinedText }]
      };
    }
  }

  if (content.content) {
    return { ...content, content: convertTemplateToLineBreaks(content.content) };
  }
  return content;
}

// Helper to build correct payment plan
function buildPaymentPlan(finalAmount: number, archivalFee: number) {
  const plan = [];
  if (archivalFee > 0) {
    plan.push({
      percent: 100,
      due_date: 'On signing',
      value: archivalFee,
      label: 'Archival Research',
    });
  }
  if (finalAmount > 0) {
    plan.push(
      { percent: 50, due_date: 'On signing', value: Math.round(finalAmount * 0.5), label: 'First Payment' },
      { percent: 25, due_date: '30 days', value: Math.round(finalAmount * 0.25), label: 'Intermediate Payment' },
      { percent: 25, due_date: '60 days', value: Math.round(finalAmount * 0.25), label: 'Final Payment' }
    );
  }
  return plan;
}

const CONTRACT_BAR_ICON_BTN =
  'btn btn-ghost btn-circle h-10 w-10 min-h-10 border-0 text-[#57534e] hover:bg-[#1c1917]/8';
const CONTRACT_BAR_SAVE_BTN =
  'btn btn-circle h-10 w-10 min-h-10 border-0 bg-[#1c1917] text-[#f7f4ee] hover:bg-black';
const CONTRACT_BAR_CANCEL_BTN =
  'btn btn-circle h-10 w-10 min-h-10 border border-[#d8d2c8] bg-white text-[#57534e] hover:bg-[#f7f4ee]';
const CONTRACT_BAR_DELETE_BTN =
  'btn btn-circle h-10 w-10 min-h-10 border-0 bg-transparent text-rose-500 hover:bg-rose-50';
const CONTRACT_BAR_AI_PRIMARY =
  'btn h-11 min-h-11 gap-2 rounded-full border-0 bg-[#1c1917] px-4 text-[#f7f4ee] hover:bg-black disabled:opacity-70';
const CONTRACT_BAR_AI_SECONDARY =
  'btn h-11 min-h-11 gap-2 rounded-full border border-[#d8d2c8] bg-white px-4 text-[#44403c] hover:border-[#a8a29e] hover:bg-[#f7f4ee] disabled:opacity-70';

function ContractBarTip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="tooltip tooltip-top z-[80]" data-tip={label}>
      {children}
    </span>
  );
}

function contractToolbarFocus(editor: Editor) {
  setTimeout(() => editor.commands.focus(), 10);
}

function sameContractPolicies(a: ContractAiPolicy[], b: ContractAiPolicy[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((row, index) => {
    const other = b[index];
    return (
      row.id === other.id &&
      row.title === other.title &&
      row.summary === other.summary &&
      row.line === other.line
    );
  });
}

/** Same tags as FIELD_TYPES in ContractPage — used by the rail “+” dropdown. */
const CONTRACT_INPUT_FIELDS: Array<{ label: string; tag: string }> = [
  { label: 'Text Field (Generic)', tag: '{{text}}' },
  { label: 'Applicant Name', tag: '{{text:applicant}}' },
  { label: 'Document Name', tag: '{{text:document}}' },
  { label: 'Country', tag: '{{text:country}}' },
  { label: 'Address', tag: '{{text:address}}' },
  { label: 'City', tag: '{{text:city}}' },
  { label: 'Postal Code', tag: '{{text:postal}}' },
  { label: 'Notes', tag: '{{text:notes}}' },
  { label: 'Reference Number', tag: '{{text:reference}}' },
  { label: 'Other Text', tag: '{{text:other}}' },
  { label: 'Signature Field', tag: '{{signature}}' },
  { label: 'Date Field', tag: '{{date}}' },
];

function nextExtraTextFieldPlaceholder(editor: Editor): string {
  const content = editor.getJSON();
  let highestId = 0;
  const findHighestId = (node: any) => {
    if (node.type === 'text' && node.text) {
      const matches = node.text.match(/\{\{text:text-(\d+)\}\}/g);
      if (matches) {
        matches.forEach((match: string) => {
          const idMatch = match.match(/text-(\d+)/);
          if (idMatch) {
            const id = parseInt(idMatch[1], 10);
            if (id > highestId) highestId = id;
          }
        });
      }
    }
    if (node.content) {
      if (Array.isArray(node.content)) {
        node.content.forEach(findHighestId);
      } else {
        findHighestId(node.content);
      }
    }
  };
  findHighestId(content);
  return `{{text:text-${highestId + 1}}}`;
}

function insertNextExtraTextField(editor: Editor) {
  editor.chain().focus().insertContent(nextExtraTextFieldPlaceholder(editor)).run();
  contractToolbarFocus(editor);
}

function insertContractInputField(editor: Editor, tag: string) {
  // Prefer unique IDs when adding a generic text field so multiple inserts stay distinct.
  if (tag === '{{text}}') {
    insertNextExtraTextField(editor);
    return;
  }
  editor.chain().focus().insertContent(tag).run();
  contractToolbarFocus(editor);
}

function contractRibbonBtnClass(active: boolean, disabled = false) {
  return [
    'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border-0 text-[13px] leading-none text-[#323130]',
    disabled ? 'cursor-not-allowed opacity-40' : active ? 'bg-[#c5c5c5]' : 'bg-transparent hover:bg-[#e1dfdd]',
  ].join(' ');
}

const FONT_FAMILIES = [
  'Arial',
  'Times New Roman',
  'Courier New',
  'Georgia',
  'Verdana',
  'Helvetica',
  'Comic Sans MS',
  'Impact',
  'Trebuchet MS',
] as const;

const FONT_SIZES = ['8px', '10px', '12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '36px', '48px'] as const;

function ContractRailDropdown({
  label,
  trigger,
  panelClassName = 'w-44',
  buttonClassName,
  placement = 'right',
  children,
}: {
  label: string;
  trigger: React.ReactNode;
  panelClassName?: string;
  buttonClassName?: string;
  /** right = beside trigger; bottom = below; up = above (for bottom-of-rail + button) */
  placement?: 'right' | 'bottom' | 'up';
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const close = useCallback(() => setOpen(false), []);

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const panel = panelRef.current;
    const panelH = panel?.offsetHeight ?? 280;
    const panelW = panel?.offsetWidth ?? 224;
    const gap = 8;

    if (placement === 'bottom') {
      setPos({
        top: Math.min(rect.bottom + gap, window.innerHeight - panelH - gap),
        left: Math.max(gap, Math.min(rect.left, window.innerWidth - panelW - gap)),
      });
      return;
    }

    if (placement === 'up') {
      setPos({
        top: Math.max(gap, rect.top - panelH - gap),
        left: Math.max(gap, Math.min(rect.right + gap, window.innerWidth - panelW - gap)),
      });
      return;
    }

    // right — flip upward when near the bottom of the viewport
    const topAligned = rect.top;
    const wouldOverflow = topAligned + panelH > window.innerHeight - gap;
    setPos({
      top: wouldOverflow ? Math.max(gap, rect.bottom - panelH) : topAligned,
      left: Math.max(gap, Math.min(rect.right + gap, window.innerWidth - panelW - gap)),
    });
  }, [placement]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    // Re-measure after paint so panel height is known (needed for upward placement)
    const raf = requestAnimationFrame(() => updatePos());
    window.addEventListener('resize', updatePos);
    const scrollRoot = triggerRef.current?.closest('.app-main-scroll');
    scrollRoot?.addEventListener('scroll', updatePos, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePos);
      scrollRoot?.removeEventListener('scroll', updatePos);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={buttonClassName || contractRibbonBtnClass(false)}
        title={label}
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[200] bg-black/10 print-hide"
              aria-hidden
              onClick={close}
            />
            <div
              ref={panelRef}
              className={`fixed z-[201] max-h-72 overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-2xl print-hide ${panelClassName}`}
              style={{ top: pos.top, left: pos.left }}
              role="menu"
            >
              {children(close)}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

function ContractEditorToolbar({ editor }: { editor: Editor }) {
  const [, setToolbarTick] = useState(0);
  const fontFamily = editor.getAttributes('fontFamily').fontFamily || 'Arial';
  const fontSize = editor.getAttributes('fontSize').fontSize || '16px';
  const canUndo = editor.can().undo();
  const canRedo = editor.can().redo();

  useEffect(() => {
    const bumpToolbar = () => setToolbarTick((tick) => tick + 1);
    editor.on('transaction', bumpToolbar);
    return () => {
      editor.off('transaction', bumpToolbar);
    };
  }, [editor]);

  return (
    <div className="contract-word-ribbon print-hide w-full max-w-full">
      <div className="flex flex-nowrap items-center gap-1 overflow-x-auto px-3 py-1.5 sm:px-4">
        <button
          type="button"
          className={contractRibbonBtnClass(false, !canUndo)}
          disabled={!canUndo}
          onClick={() => {
            editor.chain().focus().undo().run();
            contractToolbarFocus(editor);
          }}
          title="Undo"
          aria-label="Undo"
        >
          <ArrowUturnLeftIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={contractRibbonBtnClass(false, !canRedo)}
          disabled={!canRedo}
          onClick={() => {
            editor.chain().focus().redo().run();
            contractToolbarFocus(editor);
          }}
          title="Redo"
          aria-label="Redo"
        >
          <ArrowUturnRightIcon className="h-4 w-4" />
        </button>

        <span className="contract-word-ribbon-sep" aria-hidden />

        <select
          className="contract-word-ribbon-select min-w-[9.5rem]"
          value={fontFamily}
          onChange={(e) => {
            editor.chain().focus().setFontFamily(e.target.value).run();
            contractToolbarFocus(editor);
          }}
          title="Font"
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <select
          className="contract-word-ribbon-select w-[4.5rem]"
          value={fontSize}
          onChange={(e) => {
            editor.chain().focus().setFontSize(e.target.value).run();
            contractToolbarFocus(editor);
          }}
          title="Font size"
        >
          {FONT_SIZES.map((s) => (
            <option key={s} value={s}>
              {s.replace('px', '')}
            </option>
          ))}
        </select>

        <span className="contract-word-ribbon-sep" aria-hidden />

        <button
          type="button"
          className={contractRibbonBtnClass(editor.isActive('bold'))}
          onClick={() => {
            editor.chain().focus().toggleBold().run();
            contractToolbarFocus(editor);
          }}
          title="Bold"
        >
          <b className="text-sm font-bold">B</b>
        </button>
        <button
          type="button"
          className={contractRibbonBtnClass(editor.isActive('italic'))}
          onClick={() => {
            editor.chain().focus().toggleItalic().run();
            contractToolbarFocus(editor);
          }}
          title="Italic"
        >
          <i className="text-sm italic">I</i>
        </button>
        <button
          type="button"
          className={contractRibbonBtnClass(editor.isActive('underline'))}
          onClick={() => {
            editor.chain().focus().toggleUnderline().run();
            contractToolbarFocus(editor);
          }}
          title="Underline"
        >
          <u className="text-sm underline">U</u>
        </button>
        <button
          type="button"
          className={contractRibbonBtnClass(editor.isActive('strike'))}
          onClick={() => {
            editor.chain().focus().toggleStrike().run();
            contractToolbarFocus(editor);
          }}
          title="Strikethrough"
        >
          <s className="text-sm line-through">S</s>
        </button>

        <span className="contract-word-ribbon-sep" aria-hidden />

        <button
          type="button"
          className={contractRibbonBtnClass(editor.isActive({ textAlign: 'left' }))}
          onClick={() => {
            editor.chain().focus().setTextAlign('left').run();
            contractToolbarFocus(editor);
          }}
          title="Align Left"
        >
          <Bars3BottomLeftIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={contractRibbonBtnClass(editor.isActive({ textAlign: 'right' }))}
          onClick={() => {
            editor.chain().focus().setTextAlign('right').run();
            contractToolbarFocus(editor);
          }}
          title="Align Right"
        >
          <Bars3BottomRightIcon className="h-4 w-4" />
        </button>

        <span className="contract-word-ribbon-sep" aria-hidden />

        <ContractRailDropdown
          label="Insert field"
          placement="bottom"
          panelClassName="w-56"
          buttonClassName="inline-flex h-8 items-center gap-1 rounded-[3px] border border-[#8a8886] bg-white px-2.5 text-[12px] font-medium text-[#323130] hover:bg-[#e1dfdd]"
          trigger={
            <>
              <PlusIcon className="h-3.5 w-3.5 shrink-0" />
              <span>Insert field</span>
            </>
          }
        >
          {(close) =>
            CONTRACT_INPUT_FIELDS.map((field) => (
              <button
                key={field.tag}
                type="button"
                className="block w-full rounded-[3px] px-3 py-1.5 text-left text-[13px] text-[#323130] hover:bg-[#e1dfdd]"
                onClick={() => {
                  insertContractInputField(editor, field.tag);
                  close();
                }}
              >
                {field.label}
              </button>
            ))
          }
        </ContractRailDropdown>
      </div>
    </div>
  );
}

const ContractPage: React.FC<{
  mode?: 'client' | 'employee' | 'firm' | 'recruitment';
  employeeIdOverride?: number;
  firmIdOverride?: string;
  userIdOverride?: string;
  contractIdOverride?: string;
}> = ({ mode: modeProp, employeeIdOverride, firmIdOverride, userIdOverride, contractIdOverride }) => {
  const {
    leadNumber: paramLeadNumber,
    contractId: paramContractId,
    employeeId: paramEmployeeId,
    firmId: paramFirmId,
    userId: paramUserId,
  } = useParams<{
    leadNumber?: string;
    contractId?: string;
    employeeId?: string;
    firmId?: string;
    userId?: string;
  }>();
  const location = useLocation();
  const navigate = useNavigate();
  const isHrEmployeePath = location.pathname.includes('/hr/employees/') && location.pathname.includes('/contract/');
  const isRecruitmentPath =
    location.pathname.includes('/hr/recruitment/') && location.pathname.includes('/contract/');
  const isExternalFirmPath =
    location.pathname.includes('/reports/external-firms/') && location.pathname.includes('/contract/');
  const isEmployeeMode = modeProp === 'employee' || isHrEmployeePath;
  const isRecruitmentMode = modeProp === 'recruitment' || isRecruitmentPath;
  const isFirmMode = modeProp === 'firm' || isExternalFirmPath;
  const isNonClientContractMode = isEmployeeMode || isFirmMode || isRecruitmentMode;

  // Extract leadNumber from URL path manually (may be undefined if using /contract/:contractId route)
  const leadNumber = isNonClientContractMode
    ? undefined
    : paramLeadNumber || (location.pathname.startsWith('/contract/') ? undefined : location.pathname.split('/')[2]);
  // Extract contractId from URL - can be from route param or query string
  const contractId =
    contractIdOverride ||
    paramContractId ||
    new URLSearchParams(location.search).get('contractId') ||
    (location.pathname.startsWith('/contract/')
      ? location.pathname.split('/')[2]
      : isHrEmployeePath
        ? location.pathname.split('/')[5]
        : isRecruitmentPath
          ? location.pathname.split('/')[5]
          : isExternalFirmPath
            ? location.pathname.split('/')[5]
            : null);
  const employeeIdFromRoute = employeeIdOverride ?? (paramEmployeeId ? Number(paramEmployeeId) : NaN);
  const employeeId =
    Number.isFinite(employeeIdFromRoute) && employeeIdFromRoute > 0
      ? employeeIdFromRoute
      : isHrEmployeePath
        ? Number(location.pathname.split('/')[3])
        : null;
  const firmIdFromRoute = firmIdOverride ?? paramFirmId ?? null;
  const firmId =
    firmIdFromRoute ||
    (isExternalFirmPath ? location.pathname.split('/')[3] : null);
  const userId =
    userIdOverride ||
    paramUserId ||
    (isRecruitmentPath ? location.pathname.split('/')[3] : null);

  const [contract, setContract] = useState<any>(null);
  const [template, setTemplate] = useState<any>(null);
  const [client, setClient] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [allCategories, setAllCategories] = useState<any[]>([]);
  const [allEmployees, setAllEmployees] = useState<any[]>([]);
  const [allCurrencies, setAllCurrencies] = useState<Array<{ id: number | string, name: string, iso_code: string | null }>>([]);

  // Fetch categories (same logic as ClientHeader.tsx)
  useEffect(() => {
    const fetchCategories = async () => {
      try {
        const { data, error } = await supabase
          .from('misc_category')
          .select(`
            id,
            name,
            misc_maincategory ( id, name )
          `)
          .order('name');

        if (error) throw error;
        setAllCategories(data || []);
      } catch (error) {
        console.error('Error fetching categories:', error);
      }
    };
    fetchCategories();
  }, []);

  // Fetch employees
  useEffect(() => {
    const fetchEmployees = async () => {
      try {
        const { data, error } = await supabase
          .from('tenants_employee')
          .select('id, display_name, photo_url, photo')
          .order('display_name', { ascending: true });

        if (error) throw error;
        setAllEmployees(data || []);
      } catch (error) {
        console.error('Error fetching employees:', error);
      }
    };
    fetchEmployees();
  }, []);

  // Fetch currencies
  useEffect(() => {
    const fetchCurrencies = async () => {
      try {
        const { data, error } = await supabase
          .from('accounting_currencies')
          .select('id, name, iso_code')
          .order('order', { ascending: true, nullsFirst: false });

        if (error) throw error;
        setAllCurrencies(data || []);
      } catch (error) {
        console.error('Error fetching currencies:', error);
      }
    };
    fetchCurrencies();
  }, []);

  // Helper function to get category display name with main category (same logic as ClientHeader.tsx)
  const getCategoryDisplayName = (categoryId: number | string | null | undefined, fallbackCategory?: string): string => {
    if (!categoryId) {
      return fallbackCategory || '';
    }

    const category = allCategories.find((cat: any) => {
      const catId = typeof cat.id === 'bigint' ? Number(cat.id) : cat.id;
      const searchId = typeof categoryId === 'string' ? parseInt(categoryId, 10) : categoryId;
      return catId === searchId || Number(catId) === Number(searchId);
    });

    if (category) {
      if (category.misc_maincategory?.name) {
        return `${category.name} (${category.misc_maincategory.name})`;
      } else {
        return category.name;
      }
    }

    return fallbackCategory || '';
  };

  // Helper function to render lead number (same logic as ClientHeader.tsx)
  const renderLeadNumber = (): string => {
    if (!client) return leadNumber || 'N/A';

    // For new leads, id is a UUID, so we should not use it as a fallback
    // Only use id for legacy leads (where id is numeric)
    const isLegacyLead = client.lead_type === 'legacy' || client.id?.toString().startsWith('legacy_') ||
      (typeof client.id === 'number' || (typeof client.id === 'string' && !isNaN(Number(client.id)) && !client.id.includes('-')));

    // Priority: lead_number > manual_id > (id only for legacy) > leadNumber param > 'N/A'
    let displayNumber: string | number;
    if (client.lead_number) {
      displayNumber = client.lead_number;
    } else if (client.manual_id) {
      displayNumber = client.manual_id;
    } else if (isLegacyLead && client.id) {
      // For legacy leads, id is numeric, so we can use it
      displayNumber = client.id;
    } else if (leadNumber) {
      displayNumber = leadNumber;
    } else {
      return 'N/A';
    }

    const displayStr = displayNumber.toString();
    const hasExistingSuffix = displayStr.includes('/');
    let baseNumber = hasExistingSuffix ? displayStr.split('/')[0] : displayStr;
    const existingSuffix = hasExistingSuffix ? displayStr.split('/').slice(1).join('/') : null;

    // Convert L to C for success stage (stage 100)
    const isSuccessStage = client.stage === '100' || client.stage === 100;
    if (isSuccessStage && baseNumber && !baseNumber.toString().startsWith('C')) {
      baseNumber = baseNumber.toString().replace(/^L/, 'C');
    }

    // Add /1 suffix to master leads (frontend only)
    // A lead is a master if: it has no master_id AND it has subleads
    const hasNoMasterId = !client.master_id || String(client.master_id).trim() === '';
    // Note: We don't have subLeadsCount in ContractPage, so we'll skip the /1 suffix logic
    // If needed, this could be added by fetching subleads count
    const hasSubLeads = false; // ContractPage doesn't track this, but keeping structure for consistency

    // Only add /1 to master leads that actually have subleads
    // Since we don't have subLeadsCount, we'll skip this part
    // if (isMasterWithSubLeads && !hasExistingSuffix) {
    //   return `${baseNumber}/1`;
    // } else if (hasExistingSuffix) {
    //   return `${baseNumber}/${existingSuffix}`;
    // }

    if (hasExistingSuffix) {
      return `${baseNumber}/${existingSuffix}`;
    }
    return baseNumber;
  };

  /** Returns the correct /clients/:identifier path for this contract's lead (for navigation). */
  const getLeadPagePath = (): string => {
    if (isFirmMode || contract?.external_firm_id || firmId) {
      const fId = firmId || contract?.external_firm_id;
      return fId ? `/reports/external-firms?firmId=${fId}` : '/reports/external-firms';
    }
    if (isRecruitmentMode || contract?.user_id || userId) {
      return '/reports/hr-management?tab=recruitment';
    }
    if (isEmployeeMode || contract?.employee_id || employeeId) {
      const empId = employeeId || contract?.employee_id;
      return empId
        ? `/reports/hr-management/employees/${empId}?fileTab=documents`
        : '/reports/hr-management';
    }
    if (leadNumber) {
      return `/clients/${encodeURIComponent(leadNumber)}`;
    }
    if (client?.lead_number) {
      return `/clients/${encodeURIComponent(String(client.lead_number))}`;
    }
    if (client?.manual_id) {
      return `/clients/${encodeURIComponent(String(client.manual_id))}`;
    }
    if (client?.id != null) {
      const idStr = client.id.toString();
      const isLegacy = idStr.startsWith('legacy_') || client.lead_type === 'legacy';
      const segment = isLegacy ? idStr.replace(/^legacy_/, '') : idStr;
      return `/clients/${encodeURIComponent(segment)}`;
    }
    return '/clients';
  };

  /** Navigate back to the lead/client page. Uses full page navigation so the contract view reliably unmounts. */
  const goToLeadPage = () => {
    window.location.assign(getLeadPagePath());
  };

  // Helper function to get employee display name from ID (same logic as ClientHeader.tsx)
  const getEmployeeDisplayNameFromId = (employeeId: string | number | null | undefined): string => {
    if (!employeeId || employeeId === '---' || employeeId === null || employeeId === undefined) return '---';
    if (!allEmployees || allEmployees.length === 0) return '---';

    const idAsNumber = typeof employeeId === 'string' ? parseInt(employeeId, 10) : Number(employeeId);
    if (isNaN(idAsNumber)) return '---';

    const employee = allEmployees.find((emp: any) => {
      if (!emp || !emp.id) return false;
      const empId = typeof emp.id === 'bigint' ? Number(emp.id) : (typeof emp.id === 'string' ? parseInt(emp.id, 10) : Number(emp.id));
      return !isNaN(empId) && empId === idAsNumber;
    });

    return employee?.display_name || '---';
  };

  // Helper function to get employee by ID
  const getEmployeeById = (employeeId: string | number | null | undefined) => {
    if (!employeeId || employeeId === '---' || employeeId === '--' || employeeId === '') {
      return null;
    }

    const employeeById = allEmployees.find((emp: any) => {
      const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
      const searchId = typeof employeeId === 'string' ? parseInt(employeeId, 10) : employeeId;

      if (isNaN(Number(searchId))) return false;

      if (empId.toString() === searchId.toString()) return true;
      if (Number(empId) === Number(searchId)) return true;

      return false;
    });

    if (employeeById) {
      return employeeById;
    }

    if (typeof employeeId === 'string') {
      const employeeByName = allEmployees.find((emp: any) => {
        if (!emp.display_name) return false;
        return emp.display_name.trim().toLowerCase() === employeeId.trim().toLowerCase();
      });

      if (employeeByName) {
        return employeeByName;
      }
    }

    return null;
  };

  // Helper function to get employee initials
  const getEmployeeInitials = (name: string | null | undefined): string => {
    if (!name || name === '---' || name === '--' || name === 'Not assigned') return '';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.substring(0, 2).toUpperCase();
  };

  // Track image errors per employee to prevent flickering
  const imageErrorCache = useRef<Map<string | number, boolean>>(new Map());

  // Component to render employee avatar (same as ClientHeader.tsx)
  const EmployeeAvatar: React.FC<{
    employeeId: string | number | null | undefined;
    size?: 'sm' | 'md' | 'lg';
  }> = ({ employeeId, size = 'md' }) => {
    const [imageError, setImageError] = useState(false);
    const employee = getEmployeeById(employeeId);
    const sizeClasses = size === 'sm' ? 'w-8 h-8 text-xs' : size === 'md' ? 'w-12 h-12 text-sm' : 'w-16 h-16 text-base';

    if (!employee) {
      return null;
    }

    const photoUrl = employee.photo_url || employee.photo;
    const initials = getEmployeeInitials(employee.display_name);

    const cacheKey = employeeId?.toString() || '';
    const cachedError = imageErrorCache.current.get(cacheKey) || false;
    const hasError = cachedError || imageError;

    if (hasError || !photoUrl) {
      return (
        <div
          className={`${sizeClasses} rounded-full flex items-center justify-center bg-green-100 text-green-700 font-semibold flex-shrink-0`}
          title={employee.display_name}
        >
          {initials}
        </div>
      );
    }

    return (
      <img
        src={photoUrl}
        alt={employee.display_name}
        className={`${sizeClasses} rounded-full object-cover flex-shrink-0`}
        onError={() => {
          if (cacheKey) {
            imageErrorCache.current.set(cacheKey, true);
          }
          setImageError(true);
        }}
        title={employee.display_name}
      />
    );
  };

  // Same as ClientHeader: accounting_currencies join first, then allCurrencies lookup
  const getCurrencyName = (currencyId: string | number | null | undefined, accountingCurrencies?: any): string => {
    const finalCurrencyId = currencyId ?? 1;
    if (accountingCurrencies) {
      const currencyRecord = Array.isArray(accountingCurrencies) ? accountingCurrencies[0] : accountingCurrencies;
      if (currencyRecord?.name && currencyRecord.name.trim() !== '') {
        return currencyRecord.name.trim();
      }
    }
    if (!allCurrencies || allCurrencies.length === 0) {
      return '';
    }
    const currencyIdNum = typeof finalCurrencyId === 'string' ? parseInt(finalCurrencyId, 10) : Number(finalCurrencyId);
    if (isNaN(currencyIdNum)) {
      const defaultCurrency = allCurrencies.find((curr: any) => {
        if (!curr || !curr.id) return false;
        const currId = typeof curr.id === 'bigint' ? Number(curr.id) : curr.id;
        const currIdNum = typeof currId === 'string' ? parseInt(currId, 10) : Number(currId);
        return !isNaN(currIdNum) && currIdNum === 1;
      });
      if (defaultCurrency && defaultCurrency.name && defaultCurrency.name.trim() !== '') {
        return defaultCurrency.name.trim();
      }
      return '';
    }
    const currency = allCurrencies.find((curr: any) => {
      if (!curr || !curr.id) return false;
      const currId = typeof curr.id === 'bigint' ? Number(curr.id) : curr.id;
      const currIdNum = typeof currId === 'string' ? parseInt(currId, 10) : Number(currId);
      return !isNaN(currIdNum) && currIdNum === currencyIdNum;
    });
    if (currency && currency.name && currency.name.trim() !== '') {
      return currency.name.trim();
    }
    const defaultCurrency = allCurrencies.find((curr: any) => {
      if (!curr || !curr.id) return false;
      const currId = typeof curr.id === 'bigint' ? Number(curr.id) : curr.id;
      const currIdNum = typeof currId === 'string' ? parseInt(currId, 10) : Number(currId);
      return !isNaN(currIdNum) && currIdNum === 1;
    });
    if (defaultCurrency && defaultCurrency.name && defaultCurrency.name.trim() !== '') {
      return defaultCurrency.name.trim();
    }
    return '';
  };

  const [signaturePads, setSignaturePads] = useState<{ [key: string]: any }>({});
  const [editing, setEditing] = useState(false);
  const [improvingContract, setImprovingContract] = useState(false);
  const [aiChatLoading, setAiChatLoading] = useState(false);
  const [aiThinkingText, setAiThinkingText] = useState<string | null>(null);
  const [aiReviewNotes, setAiReviewNotes] = useState<string | null>(null);
  const [aiReviewChatMessages, setAiReviewChatMessages] = useState<ContractAiReviewMessage[]>([]);
  const [showAiReviewPanel, setShowAiReviewPanel] = useState(true);
  const [aiRemarksInput, setAiRemarksInput] = useState('');
  const [feePolicyProof, setFeePolicyProof] = useState<FeeAgreementProof | null>(null);
  const [feePolicies, setFeePolicies] = useState<ContractAiPolicy[]>(() =>
    FEE_AGREEMENT_PRINCIPLES.map((principle) => ({
      id: principle.id,
      title: principle.title,
      summary: principle.summary,
      line: principle.line,
    })),
  );
  const [feePolicyChecking, setFeePolicyChecking] = useState(false);
  const [feePolicyError, setFeePolicyError] = useState<string | null>(null);
  const [feePolicyModalOpen, setFeePolicyModalOpen] = useState(false);
  const [feePolicyShareChecking, setFeePolicyShareChecking] = useState(false);
  const [activePolicyHighlightId, setActivePolicyHighlightId] = useState<string | null>(null);
  const [contractHighlightMode, setContractHighlightMode] = useState<
    'policy' | 'ai-change' | 'selection' | null
  >(null);
  const [chatScopeSelection, setChatScopeSelection] = useState<{
    text: string;
    from: number;
    to: number;
  } | null>(null);
  const [policyHighlightAnchor, setPolicyHighlightAnchor] = useState<{
    policyId: string | null;
    top: number;
    left: number;
  } | null>(null);
  /** Transient “pin this selection for AI” offer — does not alter the editor until clicked. */
  const [selectionPinOffer, setSelectionPinOffer] = useState<{
    text: string;
    from: number;
    to: number;
    top: number;
    left: number;
  } | null>(null);
  const feePolicyRequestRef = useRef(0);
  const feePolicyProofRef = useRef<FeeAgreementProof | null>(null);
  feePolicyProofRef.current = feePolicyProof;
  const applyPolicyHighlightRef = useRef<(policyId: string) => void>(() => {});
  const policyHighlightRangeRef = useRef<EditorTextRange | null>(null);
  const activePolicyHighlightIdRef = useRef<string | null>(null);
  const pendingPolicyHighlightRef = useRef<string | null>(null);
  const policyCheckDirtyRef = useRef(false);
  const pendingReadonlyPinTextRef = useRef<string | null>(null);
  const feeAiWaivedRef = useRef(false);
  const feeGateRetryRef = useRef<null | (() => void)>(null);

  useEffect(() => {
    if (isNonClientContractMode) return;
    let cancelled = false;
    void loadContractAiContext().then((context) => {
      if (!cancelled) setFeePolicies(context.policies);
    });
    return () => {
      cancelled = true;
    };
  }, [isNonClientContractMode]);
  const shareCheckTokenRef = useRef(0);
  const lastMeetingSummariesRef = useRef('');
  const aiContentPendingRef = useRef<{
    doc: { type: 'doc'; content: Array<Record<string, unknown>> };
    notes: string;
    beforeText?: string;
    afterText?: string;
  } | null>(null);
  const suppressEditorSyncRef = useRef(false);
  const [contractStatuses, setContractStatuses] = useState<{ [id: string]: { status: string; signed_at?: string } }>({});

  // Reopen AI review panel when re-entering edit mode if chat history exists
  useEffect(() => {
    if (editing && (aiReviewNotes || aiReviewChatMessages.length > 0)) {
      setShowAiReviewPanel(true);
    }
  }, [editing, aiReviewNotes, aiReviewChatMessages]);

  // Prefetch RMQ context while the review panel is open so chat sends start sooner.
  useEffect(() => {
    if (!showAiReviewPanel || !client) return;
    prefetchContractAiContext({
      leadId: client.id,
      leadNumber: renderLeadNumber(),
    });
  }, [showAiReviewPanel, client?.id]);

  // Editable right panel state
  const [customPricing, setCustomPricing] = useState<any>(null);
  const [renderKey, setRenderKey] = useState(0);

  // Currency selection state
  const [currencyType, setCurrencyType] = useState<'USD' | 'NIS'>('USD'); // Main currency type (USD or NIS)
  const [subCurrency, setSubCurrency] = useState<'USD' | 'GBP' | 'EUR'>('USD'); // Sub-currency for USD type

  // VAT included/excluded state (default: included for NIS, excluded for USD/GBP/EUR)
  const [vatIncluded, setVatIncluded] = useState<boolean>(false);

  // Template change modal state
  const [showChangeTemplateModal, setShowChangeTemplateModal] = useState(false);
  const [availableTemplates, setAvailableTemplates] = useState<any[]>([]);

  // Contract Details & Pricing Modal state
  const [showDetailsAndPricingModal, setShowDetailsAndPricingModal] = useState(false);
  const [showKioskModal, setShowKioskModal] = useState(false);
  const [showSendDrawer, setShowSendDrawer] = useState(false);
  const [sendingContract, setSendingContract] = useState(false);
  const [templateSearchQuery, setTemplateSearchQuery] = useState('');
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);
  const [templateLanguageFilter, setTemplateLanguageFilter] = useState<string | null>(null);

  // Call and Email modals state
  const [showCallContactModal, setShowCallContactModal] = useState(false);
  const [showEmailContactModal, setShowEmailContactModal] = useState(false);
  const [availableContacts, setAvailableContacts] = useState<ContactInfo[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  const [callPhoneNumber, setCallPhoneNumber] = useState('');
  const [callContactName, setCallContactName] = useState('');
  const [availableLanguages, setAvailableLanguages] = useState<any[]>([]);

  // TipTap editor setup for editing - must be called before any early returns
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        paragraph: {
          HTMLAttributes: {
            dir: 'auto',
          },
        },
        heading: {
          HTMLAttributes: {
            dir: 'auto',
          },
        },
        hardBreak: {
          keepMarks: true,
        },
        bulletList: {
          HTMLAttributes: {
            dir: 'auto',
          },
        },
        orderedList: {
          HTMLAttributes: {
            dir: 'auto',
          },
        },
      }),
      Placeholder.configure({ placeholder: 'Edit contract...' }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight.configure({ multicolor: true }),
      JumpHighlightExtension,
      Color,
      TextStyle,
      FontFamily,
      FontSize,
    ],
    content: { type: 'doc', content: [] }, // Default empty content
    editable: false,
    parseOptions: {
      preserveWhitespace: 'full',
    },
    editorProps: {
      handleKeyDown: (view, event) => {
        // Let TipTap handle all keys normally
        return false;
      },
    },
  });

  const clearContractHighlights = useCallback(() => {
    clearAllJumpHighlights(editor);
    policyHighlightRangeRef.current = null;
    activePolicyHighlightIdRef.current = null;
    setActivePolicyHighlightId(null);
    setContractHighlightMode(null);
    setPolicyHighlightAnchor(null);
    setChatScopeSelection(null);
    setSelectionPinOffer(null);
  }, [editor]);

  const placePolicyHighlightAnchor = useCallback(
    (policyId: string | null, range: EditorTextRange) => {
      if (!editor) return;
      try {
        const start = editor.view.coordsAtPos(range.from);
        const end = editor.view.coordsAtPos(Math.max(range.from, range.to - 1));
        const width = policyId ? 168 : 44;
        const left = Math.min(
          window.innerWidth - width - 12,
          Math.max(12, (start.left + end.left) / 2 - width / 2),
        );
        const top = Math.max(12, start.top - 48);
        setPolicyHighlightAnchor({ policyId, top, left });
      } catch {
        setPolicyHighlightAnchor({ policyId, top: 88, left: 24 });
      }
    },
    [editor],
  );

  const readEditorSelectionForPin = useCallback(() => {
    if (!editor || !editing) return null;
    const { from, to, empty } = editor.state.selection;
    if (empty || to - from < 12) return null;
    const text = editor.state.doc.textBetween(from, to, '\n', '\n').replace(/\u00a0/g, ' ').trim();
    if (text.length < 12) return null;
    return { from, to, text };
  }, [editor, editing]);

  const pinSelectionTextForChat = useCallback(
    (text: string, range?: EditorTextRange | null) => {
      if (!editor) return;
      const excerpt = text.trim();
      if (excerpt.length < 12) return;

      let found = range && range.from < range.to ? range : null;
      if (!found) {
        found = highlightExcerptInEditor(editor, excerpt, null, 'selection', {
          select: true,
          scroll: true,
        });
      } else {
        setJumpHighlightsInEditor(editor, [{ ...found, kind: 'selection' }]);
      }

      setSelectionPinOffer(null);
      activePolicyHighlightIdRef.current = null;
      setActivePolicyHighlightId(null);
      if (found) {
        policyHighlightRangeRef.current = found;
        setChatScopeSelection({ text: excerpt, from: found.from, to: found.to });
        placePolicyHighlightAnchor(null, found);
      } else {
        // Still scope chat to the selected wording even if we couldn't map positions.
        policyHighlightRangeRef.current = null;
        setChatScopeSelection({ text: excerpt, from: 0, to: 0 });
        setPolicyHighlightAnchor(null);
        toast('Section saved for AI chat (could not jump to it in the editor).');
      }
      setContractHighlightMode('selection');
      if (!showAiReviewPanel) setShowAiReviewPanel(true);
    },
    [editor, placePolicyHighlightAnchor, showAiReviewPanel],
  );

  const pinEditorSelectionForChat = useCallback(
    (override?: { from: number; to: number; text: string } | null) => {
      const selected = override || readEditorSelectionForPin();
      if (!selected?.text) return;

      // Read-only view: enter edit mode, then pin once TipTap is mounted.
      if (!editing || !editor) {
        pendingReadonlyPinTextRef.current = selected.text;
        setSelectionPinOffer(null);
        setShowAiReviewPanel(true);
        setEditing(true);
        editor?.setEditable(true);
        return;
      }

      if (selected.from >= 0 && selected.to > selected.from) {
        pinSelectionTextForChat(selected.text, { from: selected.from, to: selected.to });
      } else {
        pinSelectionTextForChat(selected.text);
      }
    },
    [editor, editing, readEditorSelectionForPin, pinSelectionTextForChat],
  );

  const applyPolicyHighlight = useCallback(
    (policyId: string) => {
      if (!editor) {
        toast.error('Contract editor is not ready.');
        return;
      }
      const proof = feePolicyProofRef.current;
      const item = proof?.items.find((row) => row.id === policyId);
      const excerpt = displayContractExcerpt(item?.excerpt || '');
      if (!excerpt) {
        if (!proof) {
          pendingPolicyHighlightRef.current = policyId;
          toast('Policies are still checking — try again in a moment.');
        } else if (item?.present === false && !item.partial) {
          toast('This policy is missing from the contract. Use Auto fix to add it.');
        } else {
          toast('No matching passage to highlight yet.');
        }
        return;
      }

      // Replace any previous policy / AI-change / selection highlight (does not auto-expire).
      const found = highlightExcerptInEditor(editor, excerpt, null, 'policy', {
        select: false,
        scroll: true,
        placeCaret: true,
      });
      if (!found) {
        toast('Could not find that passage in the visible contract.');
        clearContractHighlights();
        return;
      }
      setChatScopeSelection(null);
      policyHighlightRangeRef.current = found;
      activePolicyHighlightIdRef.current = policyId;
      setActivePolicyHighlightId(policyId);
      setContractHighlightMode('policy');
      placePolicyHighlightAnchor(policyId, found);
    },
    [editor, placePolicyHighlightAnchor, clearContractHighlights],
  );
  applyPolicyHighlightRef.current = applyPolicyHighlight;

  const focusPolicyInContract = useCallback(
    (policyId: string) => {
      if (!editor) {
        toast.error('Contract editor is not ready.');
        return;
      }
      if (activePolicyHighlightIdRef.current === policyId && contractHighlightMode === 'policy') {
        clearContractHighlights();
        return;
      }
      // TipTap EditorContent is only mounted while editing — without this, highlights
      // land on a hidden editor while the page still shows the read-only render.
      if (!editing) {
        pendingPolicyHighlightRef.current = policyId;
        setEditing(true);
        editor.setEditable(true);
        return;
      }
      applyPolicyHighlight(policyId);
    },
    [editor, editing, applyPolicyHighlight, contractHighlightMode, clearContractHighlights],
  );

  const applyAiChangeHighlights = useCallback(
    (beforeText: string, afterText: string) => {
      if (!editor) return;
      const snippets = extractAiBodyHighlights(beforeText, afterText);
      if (!snippets.length) {
        clearContractHighlights();
        return;
      }
      const ranges = findNormalizedTextRanges(
        editor.state.doc,
        snippets.map((row) => ({ text: row.text, kind: row.kind })),
      );
      if (!ranges.length) {
        clearContractHighlights();
        return;
      }
      const applied = setJumpHighlightsInEditor(editor, ranges, {
        select: false,
        scroll: true,
        placeCaret: false,
      });
      if (!applied.length) {
        clearContractHighlights();
        return;
      }
      setChatScopeSelection(null);
      policyHighlightRangeRef.current = { from: applied[0].from, to: applied[0].to };
      activePolicyHighlightIdRef.current = null;
      setActivePolicyHighlightId(null);
      setContractHighlightMode('ai-change');
      placePolicyHighlightAnchor(null, applied[0]);
    },
    [editor, clearContractHighlights, placePolicyHighlightAnchor],
  );

  const placeSelectionPinOffer = useCallback(
    (selected: { from: number; to: number; text: string }, rect?: DOMRect | null) => {
      if (contractHighlightMode === 'policy' || contractHighlightMode === 'ai-change') {
        setSelectionPinOffer(null);
        return;
      }
      if (
        chatScopeSelection &&
        chatScopeSelection.text === selected.text &&
        (selected.from < 0 ||
          (chatScopeSelection.from === selected.from && chatScopeSelection.to === selected.to))
      ) {
        setSelectionPinOffer(null);
        return;
      }
      const width = 148;
      if (rect && rect.width >= 0) {
        const left = Math.min(
          window.innerWidth - width - 12,
          Math.max(12, rect.left + rect.width / 2 - width / 2),
        );
        const top = Math.max(12, rect.top - 44);
        setSelectionPinOffer({ ...selected, top, left });
        return;
      }
      if (editor && selected.from >= 0) {
        try {
          const start = editor.view.coordsAtPos(selected.from);
          const end = editor.view.coordsAtPos(Math.max(selected.from, selected.to - 1));
          const left = Math.min(
            window.innerWidth - width - 12,
            Math.max(12, (start.left + end.left) / 2 - width / 2),
          );
          const top = Math.max(12, start.top - 44);
          setSelectionPinOffer({ ...selected, top, left });
          return;
        } catch {
          /* fall through */
        }
      }
      setSelectionPinOffer({ ...selected, top: 88, left: 24 });
    },
    [contractHighlightMode, chatScopeSelection, editor],
  );

  // Edit mode: offer pin after TipTap selection (never auto-highlight).
  useEffect(() => {
    if (!editor || !editing) return;
    const dom = editor.view.dom;

    const clearOfferIfEmpty = () => {
      const { empty } = editor.state.selection;
      if (empty) setSelectionPinOffer(null);
    };

    const offerFromSelection = () => {
      const selected = readEditorSelectionForPin();
      if (!selected) {
        setSelectionPinOffer(null);
        return;
      }
      placeSelectionPinOffer(selected);
    };

    const cancelPendingPolicyJump = () => {
      pendingPolicyHighlightRef.current = null;
    };
    const onPointerUp = () => {
      window.setTimeout(offerFromSelection, 0);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectionPinOffer(null);
        return;
      }
      if (
        event.key === 'Shift' ||
        event.shiftKey ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown'
      ) {
        window.setTimeout(offerFromSelection, 0);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      cancelPendingPolicyJump();
      if (event.key === 'Enter' || event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete') {
        setSelectionPinOffer(null);
      }
    };

    dom.addEventListener('mousedown', cancelPendingPolicyJump);
    dom.addEventListener('mouseup', onPointerUp);
    dom.addEventListener('keyup', onKeyUp);
    dom.addEventListener('keydown', onKeyDown);
    editor.on('selectionUpdate', clearOfferIfEmpty);
    return () => {
      dom.removeEventListener('mousedown', cancelPendingPolicyJump);
      dom.removeEventListener('mouseup', onPointerUp);
      dom.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('keydown', onKeyDown);
      editor.off('selectionUpdate', clearOfferIfEmpty);
    };
  }, [editor, editing, readEditorSelectionForPin, placeSelectionPinOffer]);

  // After entering edit from a read-only highlight, pin the saved text in TipTap.
  useEffect(() => {
    if (!editing || !editor || !pendingReadonlyPinTextRef.current) return;
    const text = pendingReadonlyPinTextRef.current;
    pendingReadonlyPinTextRef.current = null;
    const timer = window.setTimeout(() => {
      pinSelectionTextForChat(text);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [editing, editor, pinSelectionTextForChat]);

  useEffect(() => {
    if (!editing || !editor || !pendingPolicyHighlightRef.current) return;
    if (!feePolicyProof) return;
    const policyId = pendingPolicyHighlightRef.current;
    pendingPolicyHighlightRef.current = null;
    const timer = window.setTimeout(() => {
      applyPolicyHighlightRef.current(policyId);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [editing, editor, feePolicyProof]);

  useEffect(() => {
    if (!policyHighlightAnchor || !editor || !policyHighlightRangeRef.current) return;
    const sync = () => {
      const range = policyHighlightRangeRef.current;
      if (!range) return;
      placePolicyHighlightAnchor(activePolicyHighlightIdRef.current, range);
    };
    window.addEventListener('scroll', sync, true);
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('scroll', sync, true);
      window.removeEventListener('resize', sync);
    };
  }, [policyHighlightAnchor, editor, placePolicyHighlightAnchor]);

  const refreshFeePolicy = useCallback(async (text: string): Promise<FeeAgreementProof> => {
    const seq = ++feePolicyRequestRef.current;
    setFeePolicyChecking(true);
    setFeePolicyError(null);
    try {
      const { policies } = await loadContractAiContext();
      if (seq === feePolicyRequestRef.current) {
        setFeePolicies((prev) => (sameContractPolicies(prev, policies) ? prev : policies));
      }
      const proof = await checkFeeAgreementPolicy(text, policies);
      if (seq === feePolicyRequestRef.current) {
        setFeePolicyProof(proof);
        // Never auto-clear jump highlights on background policy re-check.
      }
      return proof;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The fee-agreement check could not be completed.';
      if (seq === feePolicyRequestRef.current) {
        setFeePolicyError(message);
        setFeePolicyProof(null);
      }
      throw err;
    } finally {
      if (seq === feePolicyRequestRef.current) setFeePolicyChecking(false);
    }
  }, []);

  useEffect(() => {
    if (isNonClientContractMode || !editor) return;
    let timer: number | undefined;
    const runCheck = () => {
      const text = tiptapJsonToAiText(editor.getJSON());
      policyCheckDirtyRef.current = false;
      if (!text.trim()) {
        setFeePolicyProof(proveFeeAgreementQuotes('', [], feePolicies));
        return;
      }
      void refreshFeePolicy(text).catch(() => {});
    };
    const schedule = () => {
      if (!editing && !editor.isEditable && !showAiReviewPanel) return;
      policyCheckDirtyRef.current = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // Keep typing uninterrupted: wait until the editor is idle and unfocused.
        if (editor.isFocused) return;
        runCheck();
      }, 8000);
    };
    const onBlur = () => {
      if (!policyCheckDirtyRef.current) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!policyCheckDirtyRef.current) return;
        runCheck();
      }, 400);
    };
    editor.on('update', schedule);
    editor.on('blur', onBlur);
    return () => {
      editor.off('update', schedule);
      editor.off('blur', onBlur);
      window.clearTimeout(timer);
    };
  }, [editor, editing, feePolicies, isNonClientContractMode, refreshFeePolicy, showAiReviewPanel]);

  const recheckFeePolicyFromEditor = useCallback(() => {
    if (isNonClientContractMode || !editor) return;
    const text = tiptapJsonToAiText(editor.getJSON());
    if (!text.trim()) return;
    void refreshFeePolicy(text).catch(() => {});
  }, [editor, isNonClientContractMode, refreshFeePolicy]);

  // Background policy auto-check whenever the AI panel is open with contract text.
  useEffect(() => {
    if (isNonClientContractMode || !editor || !showAiReviewPanel || !contract) return;
    const currentStatus = contractStatuses[contract.id]?.status || contract.status;
    if (currentStatus === 'signed') return;
    const text = tiptapJsonToAiText(editor.getJSON());
    if (!text.trim()) return;
    const timer = window.setTimeout(() => {
      void refreshFeePolicy(text).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
    // Intentionally omit feePolicies / contractStatuses object identity to avoid re-check loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNonClientContractMode, editor, showAiReviewPanel, contract?.id, refreshFeePolicy]);

  // Field insertion constants (similar to ContractTemplatesManager)
  const DYNAMIC_FIELDS = [
    { label: 'Client Name', tag: '{{client_name}}' },
    { label: 'Client Phone', tag: '{{client_phone}}' },
    { label: 'Client Email', tag: '{{client_email}}' },
    { label: 'Signature', tag: '{{signature}}' },
    { label: 'Date', tag: '{{date}}' },
  ];

  const FIELD_TYPES = [
    { label: 'Text Field (Generic)', tag: '{{text}}' },
    { label: 'Applicant Name', tag: '{{text:applicant}}' },
    { label: 'Document Name', tag: '{{text:document}}' },
    { label: 'Country', tag: '{{text:country}}' },
    { label: 'Address', tag: '{{text:address}}' },
    { label: 'City', tag: '{{text:city}}' },
    { label: 'Postal Code', tag: '{{text:postal}}' },
    { label: 'Notes', tag: '{{text:notes}}' },
    { label: 'Reference Number', tag: '{{text:reference}}' },
    { label: 'Other Text', tag: '{{text:other}}' },
    { label: 'Signature Field', tag: '{{signature}}' },
    { label: 'Date Field', tag: '{{date}}' },
  ];

  const PRICING_FIELDS = [
    { label: 'Applicant Count', tag: '{{applicant_count}}' },
    { label: 'Price Per Applicant', tag: '{{price_per_applicant}}' },
    { label: 'Total Amount', tag: '{{total_amount}}' },
    { label: 'Discount Percentage', tag: '{{discount_percentage}}' },
    { label: 'Discount Amount', tag: '{{discount_amount}}' },
    { label: 'Final Amount', tag: '{{final_amount}}' },
    { label: 'Currency', tag: '{{currency}}' },
  ];

  const PAYMENT_PLAN_FIELDS = [
    { label: 'Payment Plan Row', tag: '{{payment_plan_row}}' },
    { label: 'Payment Percent', tag: '{{payment_1_percent}}' },
    { label: 'Payment Due', tag: '{{payment_1_due}}' },
    { label: 'Payment Amount', tag: '{{payment_1_value}}' },
  ];

  // Insert field into editor
  const insertField = (tag: string) => {
    if (editor && editing) {
      editor.chain().focus().insertContent(tag).run();
    }
  };

  // Add at the top, after useState declarations
  const [clientInputs, setClientInputs] = useState<{ [key: string]: string }>({});

  // State for draggable fields
  const [draggableFields, setDraggableFields] = useState<Array<{ id: string; type: 'text' | 'date' | 'signature'; x: number; y: number }>>([]);
  const [draggingField, setDraggingField] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // State to track editor content changes for re-rendering placeholders as input boxes
  const [editorContentKey, setEditorContentKey] = useState(0);

  // State to track positions of draggable fields in edit mode
  const [fieldPositions, setFieldPositions] = useState<{ [key: string]: { x: number; y: number } }>({});
  const [draggingFieldId, setDraggingFieldId] = useState<string | null>(null);

  // Collapse/expand state for individual boxes
  const [isContractDetailsExpanded, setIsContractDetailsExpanded] = useState(true);
  const [isPricingExpanded, setIsPricingExpanded] = useState(true);

  // Track last content hash to prevent unnecessary updates
  const lastContentHashRef = useRef<string>('');
  const lastEditSourceRef = useRef<string>('');
  const lastEditPricingRef = useRef<string>('');
  const readonlyViewCacheRef = useRef<{ key: string; node: React.ReactNode }>({ key: '', node: null });
  const readonlyCacheHitLogsRef = useRef(0);
  const lastEditingStateRef = useRef<boolean>(false);

  // Ref for contract content area (for PDF generation)
  const contractContentRef = useRef<HTMLDivElement>(null);

  // View mode: allow selecting contract text and offering Highlight for AI.
  useEffect(() => {
    if (editing) return;
    const currentStatus = contract
      ? contractStatuses[contract.id]?.status || contract.status
      : 'draft';
    if (currentStatus === 'signed') return;
    const root = contractContentRef.current;
    if (!root) return;

    const offerFromDomSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        setSelectionPinOffer(null);
        return;
      }
      const anchor = sel.anchorNode;
      if (!anchor || !root.contains(anchor)) {
        setSelectionPinOffer(null);
        return;
      }
      const text = sel.toString().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      if (text.length < 12) {
        setSelectionPinOffer(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      placeSelectionPinOffer({ text, from: -1, to: -1 }, rect);
    };

    const onPointerUp = () => {
      window.setTimeout(offerFromDomSelection, 0);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectionPinOffer(null);
    };

    root.addEventListener('mouseup', onPointerUp);
    document.addEventListener('keyup', onKeyUp);
    return () => {
      root.removeEventListener('mouseup', onPointerUp);
      document.removeEventListener('keyup', onKeyUp);
    };
  }, [editing, contract, contractStatuses, placeSelectionPinOffer, renderKey]);

  // PDF loading state
  const [pdfLoading, setPdfLoading] = useState(false);

  // Fetch client data
  useEffect(() => {
    const fetchClient = async () => {
      if (!leadNumber) {
        return;
      }
      try {
        console.log('ContractPage: fetchClient called with leadNumber:', leadNumber);

        // Check if this is a legacy lead
        const isLegacyLead = leadNumber?.toString().startsWith('legacy_') ||
          (!isNaN(Number(leadNumber)));

        console.log('ContractPage: fetchClient - isLegacyLead:', isLegacyLead);

        let clientData = null;

        if (isLegacyLead) {
          // For legacy leads, fetch from leads_lead table with currency information
          const legacyId = leadNumber.toString().replace('legacy_', '');
          console.log('ContractPage: fetchClient - fetching from leads_lead with id:', legacyId);

          const { data: legacyClient, error: legacyError } = await supabase
            .from('leads_lead')
            .select(`
              *,
              accounting_currencies!leads_lead_currency_id_fkey ( id, iso_code, name ),
              misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
              closer_employee:tenants_employee!fk_leads_lead_closer_id ( id, display_name )
            `)
            .eq('id', legacyId)
            .single();

          if (legacyError) {
            console.error('ContractPage: Error fetching legacy client:', legacyError);
            return;
          }

          if (legacyClient) {
            const currencyRecord = Array.isArray(legacyClient.accounting_currencies)
              ? legacyClient.accounting_currencies[0]
              : legacyClient.accounting_currencies;
            const balance_currency = (currencyRecord?.name || currencyRecord?.iso_code || '₪').trim() || '₪';

            const cat = legacyClient.misc_category;
            const mainCat = cat && (Array.isArray(cat.misc_maincategory) ? cat.misc_maincategory[0] : cat.misc_maincategory);
            const categoryDisplay = cat?.name ? (mainCat?.name ? `${cat.name} (${mainCat.name})` : cat.name) : String(legacyClient.category_id || legacyClient.category || '');

            const closerRecord = legacyClient.closer_employee;
            const closerDisplay = closerRecord && (Array.isArray(closerRecord) ? closerRecord[0]?.display_name : closerRecord.display_name);

            clientData = {
              ...legacyClient,
              id: `legacy_${legacyClient.id}`,
              lead_number: String(legacyClient.id),
              stage: String(legacyClient.stage || ''),
              source: String(legacyClient.source_id || ''),
              created_at: legacyClient.cdate,
              updated_at: legacyClient.udate,
              notes: legacyClient.notes || '',
              special_notes: legacyClient.special_notes || '',
              next_followup: legacyClient.next_followup || '',
              probability: String(legacyClient.probability || ''),
              category: categoryDisplay,
              language: String(legacyClient.language_id || ''),
              balance: String(legacyClient.total || ''),
              lead_type: 'legacy',
              client_country: null,
              closer: closerDisplay ?? legacyClient.closer_id ?? null,
              closer_id: legacyClient.closer_id ?? null,
              handler: null,
              unactivation_reason: null,
              balance_currency,
            };

          }
        } else {
          // For new leads, fetch from leads table with category and currency joins
          console.log('ContractPage: fetchClient - fetching from leads with id:', leadNumber);

          const { data: newClient, error: newError } = await supabase
            .from('leads')
            .select(`
              *,
              misc_category!fk_leads_category_id ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
              accounting_currencies!leads_currency_id_fkey ( id, name, iso_code )
            `)
            .eq('lead_number', leadNumber)
            .single();

          if (newError) {
            console.error('ContractPage: Error fetching new client:', newError);
            return;
          }

          if (newClient) {
            const currencyRecord = newClient.accounting_currencies && (Array.isArray(newClient.accounting_currencies) ? newClient.accounting_currencies[0] : newClient.accounting_currencies);
            const balance_currency = (currencyRecord?.name || currencyRecord?.iso_code || '₪').trim() || '₪';
            const cat = newClient.misc_category;
            const mainCat = cat && (Array.isArray(cat.misc_maincategory) ? cat.misc_maincategory[0] : cat.misc_maincategory);
            const categoryDisplay = cat?.name ? (mainCat?.name ? `${cat.name} (${mainCat.name})` : cat.name) : String(newClient.category_id ?? newClient.category ?? '');
            clientData = { ...newClient, balance_currency: balance_currency || newClient.balance_currency, category: categoryDisplay || newClient.category };
          } else {
            clientData = newClient;
          }
        }

        console.log('ContractPage: fetchClient - setting client data:', clientData);
        setClient(clientData);

      } catch (error) {
        console.error('ContractPage: Error in fetchClient:', error);
      }
    };

    // Fetch client either by leadNumber or after contract is loaded
    if (leadNumber) {
      fetchClient();
    }
    // If we only have contractId, we'll fetch client after contract is loaded
  }, [leadNumber]);

  // Fetch contract data
  useEffect(() => {
    const fetchContract = async () => {
      try {
        console.log('ContractPage: fetchContract called with:', { leadNumber, contractId });

        let query = supabase
          .from('contracts')
          .select(`
            *,
            contract_templates (
              id,
              name,
              content,
              default_pricing_tiers_usd,
              default_pricing_tiers_nis,
              default_pricing_tiers
            )
          `);

        // If we only have contractId (no leadNumber), fetch contract directly
        if (contractId && !leadNumber) {
          console.log('ContractPage: Fetching contract directly by contractId:', contractId);
          query = query.eq('id', contractId);
        } else if (leadNumber) {
          // Check if this is a legacy lead
          // Legacy leads can be identified by:
          // 1. Starting with 'legacy_' prefix
          // 2. Being a numeric string (UUIDs are not numeric)
          const isLegacyLead = leadNumber.toString().startsWith('legacy_') ||
            (!isNaN(Number(leadNumber)));

          console.log('ContractPage: isLegacyLead:', isLegacyLead, 'leadNumber:', leadNumber);

          if (isLegacyLead) {
            // For legacy leads, use legacy_id
            const legacyId = leadNumber.toString().replace('legacy_', '');
            console.log('ContractPage: Using legacy_id:', legacyId);
            query = query.eq('legacy_id', legacyId);
          } else {
            // For new leads, we need to get the UUID from the leads table first
            console.log('ContractPage: Fetching UUID for lead_number:', leadNumber);
            const { data: leadData, error: leadError } = await supabase
              .from('leads')
              .select('id')
              .eq('lead_number', leadNumber)
              .single();

            if (leadError) {
              console.error('ContractPage: Error fetching lead UUID:', leadError);
              return;
            }

            if (!leadData) {
              console.error('ContractPage: No lead found for lead_number:', leadNumber);
              return;
            }

            console.log('ContractPage: Using client_id (UUID):', leadData.id);
            query = query.eq('client_id', leadData.id);
          }

          // If we have a specific contractId, filter by that too
          if (contractId) {
            console.log('ContractPage: Also filtering by contractId:', contractId);
            query = query.eq('id', contractId);
          }
        } else {
          console.error('ContractPage: No contractId or leadNumber provided');
          setLoading(false);
          return;
        }

        console.log('ContractPage: Executing query...');
        let { data: contractData, error } = await query.maybeSingle();

        console.log('ContractPage: Query result:', { contractData, error });

        // If no contract found in contracts table and this is a legacy lead, try lead_leadcontact table
        if (!contractData && leadNumber) {
          const isLegacyLead = leadNumber.toString().startsWith('legacy_') ||
            (!isNaN(Number(leadNumber)));

          if (isLegacyLead) {
            const legacyId = leadNumber.toString().replace('legacy_', '');
            console.log('ContractPage: No contract in contracts table, trying lead_leadcontact for legacy_id:', legacyId);

            // Try fetching from lead_leadcontact table
            const { data: legacyContractData, error: legacyError } = await supabase
              .from('lead_leadcontact')
              .select('*')
              .eq('lead_id', legacyId)
              .maybeSingle();

            if (!legacyError && legacyContractData) {
              // Check if there's contract HTML
              const hasContractHtml = legacyContractData.contract_html && legacyContractData.contract_html.trim() !== '' && legacyContractData.contract_html !== '\\N';
              const hasSignedContractHtml = legacyContractData.signed_contract_html && legacyContractData.signed_contract_html.trim() !== '' && legacyContractData.signed_contract_html !== '\\N';

              if (hasContractHtml || hasSignedContractHtml) {
                // Transform legacy contract to match contracts table format for ContractPage
                contractData = {
                  id: `legacy_${legacyContractData.id}`,
                  legacy_id: legacyId,
                  contract_html: hasContractHtml ? legacyContractData.contract_html : null,
                  signed_contract_html: hasSignedContractHtml ? legacyContractData.signed_contract_html : null,
                  status: hasSignedContractHtml ? 'signed' : 'draft',
                  isLegacyContract: true,
                  lead_leadcontact_id: legacyContractData.id
                };
                error = null;
                console.log('ContractPage: Found legacy contract in lead_leadcontact:', contractData);
              }
            }
          }
        }

        if (error) {
          console.error('Error fetching contract:', error);
          setLoading(false);
          return;
        }

        if (!contractData) {
          console.error('ContractPage: No contract found');
          setLoading(false);
          return;
        }

        console.log('ContractPage: Setting contract data:', contractData);
        setContract(contractData);

        // If we don't have leadNumber but have a contract, fetch the client from the contract's client_id or legacy_id
        let clientLoaded = false;
        if (
          !leadNumber &&
          (contractData.employee_id || isEmployeeMode) &&
          (contractData.employee_id || employeeId)
        ) {
          const empId = Number(contractData.employee_id || employeeId);
          try {
            const profile = await fetchEmployeeProfileById(empId);
            if (profile) {
              setClient({
                id: `employee_${profile.id}`,
                name: profile.official_name || profile.display_name,
                email: profile.email || contractData.contact_email || '',
                phone: profile.phone || profile.mobile || '',
                mobile: profile.mobile || '',
                lead_number: `EMP-${profile.id}`,
                lead_type: 'employee',
                department: profile.department_name,
                photo_url: profile.photo_url || null,
                employee_id: profile.id,
              });
              clientLoaded = true;
            }
          } catch (empErr) {
            console.error('ContractPage: Error fetching employee for contract:', empErr);
          }
        } else if (
          !leadNumber &&
          (contractData.user_id || isRecruitmentMode) &&
          (contractData.user_id || userId)
        ) {
          const uId = String(contractData.user_id || userId);
          try {
            const profile = await fetchRecruitmentUserById(uId);
            if (profile) {
              setClient({
                id: `user_${profile.id}`,
                name: recruitmentUserDisplayName(profile),
                email: profile.email || contractData.contact_email || '',
                phone: '',
                mobile: '',
                lead_number: `USER-${String(profile.id).slice(0, 8)}`,
                lead_type: 'recruitment',
                photo_url: null,
                user_id: profile.id,
              });
              clientLoaded = true;
            }
          } catch (userErr) {
            console.error('ContractPage: Error fetching recruitment user for contract:', userErr);
          }
        } else if (
          !leadNumber &&
          (contractData.external_firm_id || isFirmMode) &&
          (contractData.external_firm_id || firmId)
        ) {
          const fId = String(contractData.external_firm_id || firmId);
          try {
            const { data: firmData, error: firmErr } = await supabase
              .from('firms')
              .select('id, name, legal_name, profile_image_url, website, vat_number, address')
              .eq('id', fId)
              .maybeSingle();

            if (firmErr) {
              console.error('ContractPage: Error fetching firm for contract:', firmErr);
            } else if (firmData) {
              setClient({
                id: `firm_${firmData.id}`,
                name: firmData.legal_name || firmData.name,
                email: contractData.contact_email || '',
                phone: '',
                mobile: '',
                lead_number: `FIRM-${String(firmData.id).slice(0, 8)}`,
                lead_type: 'firm',
                photo_url: firmData.profile_image_url || null,
                external_firm_id: firmData.id,
              });
              clientLoaded = true;
            }
          } catch (firmLoadErr) {
            console.error('ContractPage: Exception fetching firm for contract:', firmLoadErr);
          }
        } else if (!leadNumber && (contractData.client_id || contractData.legacy_id)) {
          try {
            let clientData = null;
            let clientError = null;

            // Check if this is a legacy lead (has legacy_id but no client_id)
            if (contractData.legacy_id && !contractData.client_id) {
              console.log('ContractPage: Fetching legacy client from contract legacy_id:', contractData.legacy_id);
              const { data: legacyClient, error: legacyError } = await supabase
                .from('leads_lead')
                .select(`
                  *,
                  accounting_currencies!leads_lead_currency_id_fkey ( id, iso_code, name ),
                  misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
                  closer_employee:tenants_employee!fk_leads_lead_closer_id ( id, display_name )
                `)
                .eq('id', contractData.legacy_id)
                .single();

              if (legacyError) {
                console.error('ContractPage: Error fetching legacy client:', legacyError);
                clientError = legacyError;
              } else if (legacyClient) {
                const currencyRecord = Array.isArray(legacyClient.accounting_currencies)
                  ? legacyClient.accounting_currencies[0]
                  : legacyClient.accounting_currencies;
                const balance_currency = (currencyRecord?.name || currencyRecord?.iso_code || '₪').trim() || '₪';
                const cat = legacyClient.misc_category;
                const mainCat = cat && (Array.isArray(cat.misc_maincategory) ? cat.misc_maincategory[0] : cat.misc_maincategory);
                const categoryDisplay = cat?.name ? (mainCat?.name ? `${cat.name} (${mainCat.name})` : cat.name) : String(legacyClient.category_id || legacyClient.category || '');
                const closerRecord = legacyClient.closer_employee;
                const closerDisplay = closerRecord && (Array.isArray(closerRecord) ? closerRecord[0]?.display_name : closerRecord.display_name);

                clientData = {
                  ...legacyClient,
                  id: `legacy_${legacyClient.id}`,
                  lead_number: String(legacyClient.id),
                  stage: String(legacyClient.stage || ''),
                  source: String(legacyClient.source_id || ''),
                  created_at: legacyClient.cdate,
                  updated_at: legacyClient.udate,
                  notes: legacyClient.notes || '',
                  special_notes: legacyClient.special_notes || '',
                  next_followup: legacyClient.next_followup || '',
                  probability: String(legacyClient.probability || ''),
                  category: categoryDisplay,
                  language: String(legacyClient.language_id || ''),
                  balance: String(legacyClient.total || ''),
                  lead_type: 'legacy',
                  client_country: null,
                  closer: closerDisplay ?? legacyClient.closer_id ?? null,
                  closer_id: legacyClient.closer_id ?? null,
                  handler: null,
                  unactivation_reason: null,
                  balance_currency,
                };
              }
            } else if (contractData.client_id) {
              // For new leads, fetch from leads table with category and currency joins
              console.log('ContractPage: Fetching client from contract client_id:', contractData.client_id);
              const { data: newClient, error: newError } = await supabase
                .from('leads')
                .select(`
                  *,
                  misc_category!fk_leads_category_id ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
                  accounting_currencies!leads_currency_id_fkey ( id, name, iso_code )
                `)
                .eq('id', contractData.client_id)
                .single();

              if (newError) {
                console.error('ContractPage: Error fetching client:', newError);
                clientError = newError;
              } else if (newClient) {
                const currencyRecord = newClient.accounting_currencies && (Array.isArray(newClient.accounting_currencies) ? newClient.accounting_currencies[0] : newClient.accounting_currencies);
                const balance_currency = (currencyRecord?.name || currencyRecord?.iso_code || '₪').trim() || '₪';
                const cat = newClient.misc_category;
                const mainCat = cat && (Array.isArray(cat.misc_maincategory) ? cat.misc_maincategory[0] : cat.misc_maincategory);
                const categoryDisplay = cat?.name ? (mainCat?.name ? `${cat.name} (${mainCat.name})` : cat.name) : String(newClient.category_id ?? newClient.category ?? '');
                clientData = { ...newClient, balance_currency: balance_currency || newClient.balance_currency, category: categoryDisplay || newClient.category };
              }
            }

            if (clientError) {
              console.error('ContractPage: Error fetching client from contract:', clientError);
              // Don't return - continue to set loading to false
            } else if (clientData) {
              console.log('ContractPage: Setting client data from contract:', clientData);
              setClient(clientData);
              clientLoaded = true;
            }
          } catch (err) {
            console.error('ContractPage: Exception fetching client:', err);
            // Don't return - continue to set loading to false
          }
        } else if (leadNumber) {
          // Client should already be loaded from the fetchClient useEffect
          clientLoaded = true;
        }

        // Fetch template - check if it's a legacy template or new template
        let templateData = unwrapTemplateRelation(contractData.contract_templates);

        // If no template from join, check if we need to fetch from misc_contracttemplate (legacy)
        // This can happen if:
        // 1. template_id is set but join didn't work
        // 2. template_id is NULL and legacy_template_id is in custom_pricing (new scenario)
        if (!templateData) {
          // First check if template_id is set
          if (contractData.template_id) {
            console.log('ContractPage: No template from join, checking if legacy template:', contractData.template_id);
            const isLegacyTemplate = !isNaN(Number(contractData.template_id)) || contractData.template_id.toString().startsWith('legacy_');

            if (isLegacyTemplate) {
              const templateId = contractData.template_id.toString().replace('legacy_', '');
              console.log('ContractPage: Fetching legacy template from misc_contracttemplate:', templateId);
              const { data: legacyTemplate, error: legacyTemplateError } = await supabase
                .from('misc_contracttemplate')
                .select('*')
                .eq('id', templateId)
                .single();

              if (!legacyTemplateError && legacyTemplate) {
                console.log('ContractPage: Found legacy template:', legacyTemplate);
                templateData = legacyTemplate;
              } else {
                console.error('ContractPage: Error fetching legacy template:', legacyTemplateError);
              }
            } else {
              // Not a legacy template, try fetching from contract_templates
              console.log('ContractPage: Fetching template from contract_templates:', contractData.template_id);
              const { data: newTemplate, error: newTemplateError } = await supabase
                .from('contract_templates')
                .select('*')
                .eq('id', contractData.template_id)
                .single();

              if (!newTemplateError && newTemplate) {
                console.log('ContractPage: Found template from contract_templates:', newTemplate);
                templateData = newTemplate;
              } else {
                console.error('ContractPage: Error fetching template from contract_templates:', newTemplateError);
              }
            }
          }
          // If template_id is NULL, check for legacy_template_id in custom_pricing
          else if (contractData.custom_pricing?.legacy_template_id) {
            const legacyTemplateId = contractData.custom_pricing.legacy_template_id;
            console.log('ContractPage: template_id is NULL, fetching legacy template from custom_pricing.legacy_template_id:', legacyTemplateId);
            const { data: legacyTemplate, error: legacyTemplateError } = await supabase
              .from('misc_contracttemplate')
              .select('*')
              .eq('id', legacyTemplateId)
              .single();

            if (!legacyTemplateError && legacyTemplate) {
              console.log('ContractPage: Found legacy template from custom_pricing:', legacyTemplate);
              templateData = legacyTemplate;
            } else {
              console.error('ContractPage: Error fetching legacy template from custom_pricing:', legacyTemplateError);
            }
          }
        }

        // Employee / recruitment / firm drafts must own their body in custom_content.
        // Snapshot once for legacy rows that still only pointed at the admin template.
        if (templateData?.content) {
          contractData = await ensurePerEntityContractContentSnapshot({
            contract: contractData,
            templateContent: templateData.content,
          });
          setContract(contractData);
        }

        // Set the template if available
        if (templateData) {
          console.log('Original template content:', templateData.content);
          // Process template to add text and signature placeholders
          const processedTemplate = {
            ...templateData,
            content: templateData.content ?
              preprocessTemplatePlaceholders(templateData.content) :
              templateData.content
          };
          console.log('📋 Processed template content:', processedTemplate.content);
          console.log('📋 Setting template:', processedTemplate);
          setTemplate(processedTemplate);

          // Immediately set the editor content if editor is available
          if (editor && processedTemplate.content) {
            console.log('🎯 Setting editor content immediately:', processedTemplate.content);

            // Normalize content to ensure it's valid TipTap JSON
            let processedContent = normalizeTiptapContent(processedTemplate.content);
            processedContent = JSON.parse(JSON.stringify(processedContent)); // Deep clone

            if (customPricing && client) {
              // Replace pricing and other placeholders but keep {{text}} and {{signature}} for the custom renderer
              processedContent = fillPlaceholdersInTiptapContent(processedContent, customPricing, client, contract, editing, { current: 0 });
            }

            // Clean up any empty nodes
            processedContent = cleanTiptapContent(processedContent);

            // Final validation before setting content
            if (!processedContent || processedContent.type !== 'doc') {
              console.error('❌ Invalid content after processing, resetting to empty doc. Content:', processedContent);
              processedContent = { type: 'doc', content: [] };
            }

            try {
              editor.commands.setContent(processedContent);
              editor.setEditable(editing);
            } catch (error) {
              console.error('❌ Error setting editor content:', error);
              console.error('❌ Content that failed:', processedContent);
              // Try with empty doc as fallback
              editor.commands.setContent({ type: 'doc', content: [] });
              editor.setEditable(editing);
            }
          }
        }

        // Get currency symbol based on selection
        const getCurrencySymbol = (type: 'USD' | 'NIS', sub?: 'USD' | 'GBP' | 'EUR') => {
          if (type === 'NIS') return '₪';
          if (sub === 'EUR') return '€';
          if (sub === 'GBP') return '£';
          return '$';
        };

        // Set the custom pricing if available
        if (contractData.custom_pricing) {
          console.log('ContractPage: Setting custom pricing:', contractData.custom_pricing);
          // Determine currency type from existing pricing (use contract's currency, not lead's)
          const existingCurrency = contractData.custom_pricing.currency || templateData?.default_currency || '$';
          const existingIsNIS = existingCurrency === '₪' || existingCurrency === 'ILS' || existingCurrency === 'NIS';
          const existingCurrencyType = existingIsNIS ? 'NIS' : 'USD';
          let existingSubCurrency: 'USD' | 'GBP' | 'EUR' = 'USD';
          if (!existingIsNIS) {
            if (existingCurrency === '€' || existingCurrency === 'EUR') existingSubCurrency = 'EUR';
            else if (existingCurrency === '£' || existingCurrency === 'GBP') existingSubCurrency = 'GBP';
            else existingSubCurrency = 'USD';
          }

          setCurrencyType(existingCurrencyType);
          if (!existingIsNIS) setSubCurrency(existingSubCurrency);

          // Refresh pricing tiers from template defaults while keeping user customizations
          let refreshedPricingTiers: { [key: string]: number } = { ...contractData.custom_pricing.pricing_tiers };

          if (templateData) {
            // Get fresh pricing tiers from template based on currency type
            let templatePricingTiers: { [key: string]: number } = {};
            if (existingCurrencyType === 'NIS' && templateData.default_pricing_tiers_nis) {
              templatePricingTiers = templateData.default_pricing_tiers_nis;
            } else if (existingCurrencyType === 'USD' && templateData.default_pricing_tiers_usd) {
              templatePricingTiers = templateData.default_pricing_tiers_usd;
            } else if (templateData.default_pricing_tiers) {
              // Fallback to legacy default_pricing_tiers
              templatePricingTiers = templateData.default_pricing_tiers;
            }

            // Update pricing tiers with fresh template defaults
            if (Object.keys(templatePricingTiers).length > 0) {
              console.log('ContractPage: Refreshing pricing tiers from template defaults:', templatePricingTiers);
              refreshedPricingTiers = { ...templatePricingTiers };
            }
          }

          // Recalculate totals if pricing tiers were updated
          const applicantCount = contractData.custom_pricing.applicant_count || contractData.applicant_count || 1;
          const getCurrentTierKey = (count: number) => {
            if (count === 1) return '1';
            if (count === 2) return '2';
            if (count === 3) return '3';
            if (count >= 4 && count <= 7) return '4-7';
            if (count >= 8 && count <= 9) return '8-9';
            if (count >= 10 && count <= 15) return '10-15';
            return '16+';
          };

          const currentTierKey = getCurrentTierKey(applicantCount);
          const currentPricePerApplicant = refreshedPricingTiers[currentTierKey] || contractData.custom_pricing.pricing_tiers?.[currentTierKey] || 0;

          // Recalculate total_amount based on refreshed pricing tiers
          const recalculatedTotal = currentPricePerApplicant * applicantCount;

          // Preserve user customizations but update pricing tiers and recalculated totals
          // IMPORTANT: Preserve existing payment_plan if it exists, don't overwrite it
          const pricingWithVat = {
            ...contractData.custom_pricing,
            pricing_tiers: refreshedPricingTiers, // Use fresh template defaults
            total_amount: recalculatedTotal, // Recalculate based on fresh tiers
            // Recalculate final_amount if no discount, otherwise preserve discount but update base
            final_amount: contractData.custom_pricing.discount_percentage
              ? Math.round(recalculatedTotal * (1 - (contractData.custom_pricing.discount_percentage / 100)))
              : recalculatedTotal,
            discount_amount: contractData.custom_pricing.discount_percentage
              ? Math.round(recalculatedTotal * (contractData.custom_pricing.discount_percentage / 100))
              : 0,
            // Preserve payment_plan if it exists, otherwise let useEffect handle it
            payment_plan: contractData.custom_pricing.payment_plan || null
          };

          console.log('ContractPage: Updated pricing with fresh template defaults:', pricingWithVat);
          setCustomPricing(pricingWithVat);

          // Save refreshed pricing tiers to database to persist template defaults
          // Save asynchronously to avoid blocking
          (async () => {
            try {
              const { error } = await supabase
                .from('contracts')
                .update({ custom_pricing: pricingWithVat })
                .eq('id', contractData.id);
              if (error) {
                console.error('ContractPage: Error saving refreshed pricing tiers:', error);
              } else {
                console.log('ContractPage: Successfully saved refreshed pricing tiers to database');
                // Update local contract state to reflect saved pricing
                setContract((prev: any) => ({ ...prev, custom_pricing: pricingWithVat }));
              }
            } catch (err) {
              console.error('ContractPage: Exception saving refreshed pricing tiers:', err);
            }
          })();
        } else {
          console.log('ContractPage: No custom pricing found in contract data, initializing with defaults');

          // Get currency from template (not from lead)
          // Check if we have templateData (which could be from contract_templates or misc_contracttemplate)
          const templateCurrency = templateData?.default_currency || '$';
          const isNIS = templateCurrency === '₪' || templateCurrency === 'ILS' || templateCurrency === 'NIS';
          const initialCurrencyType: 'USD' | 'NIS' = isNIS ? 'NIS' : 'USD';
          let initialSubCurrency: 'USD' | 'GBP' | 'EUR' = 'USD';
          if (!isNIS) {
            if (templateCurrency === '€' || templateCurrency === 'EUR') initialSubCurrency = 'EUR';
            else if (templateCurrency === '£' || templateCurrency === 'GBP') initialSubCurrency = 'GBP';
            else initialSubCurrency = 'USD';
          }

          // Set currency type and sub-currency state
          setCurrencyType(initialCurrencyType);
          if (!isNIS) {
            setSubCurrency(initialSubCurrency);
          }

          // Get pricing tiers from template based on currency type
          // Works for both contract_templates and misc_contracttemplate
          let pricingTiers: { [key: string]: number } = {};

          if (templateData) {
            if (initialCurrencyType === 'NIS' && templateData.default_pricing_tiers_nis) {
              pricingTiers = templateData.default_pricing_tiers_nis;
            } else if (initialCurrencyType === 'USD' && templateData.default_pricing_tiers_usd) {
              pricingTiers = templateData.default_pricing_tiers_usd;
            } else if (templateData.default_pricing_tiers) {
              // Fallback to legacy default_pricing_tiers
              pricingTiers = templateData.default_pricing_tiers;
            }
          }

          // Calculate initial totals from pricing tiers
          const applicantCount = contractData.applicant_count || 1;
          const getCurrentTierKey = (count: number) => {
            if (count === 1) return '1';
            if (count === 2) return '2';
            if (count === 3) return '3';
            if (count >= 4 && count <= 7) return '4-7';
            if (count >= 8 && count <= 9) return '8-9';
            if (count >= 10 && count <= 15) return '10-15';
            return '16+';
          };

          const currentTierKey = getCurrentTierKey(applicantCount);
          const currentPricePerApplicant = pricingTiers[currentTierKey] || 0;
          const total = currentPricePerApplicant * applicantCount;

          // Initialize with default pricing structure using template pricing tiers
          const defaultPricing = {
            applicant_count: applicantCount,
            pricing_tiers: pricingTiers,
            total_amount: total,
            discount_percentage: 0,
            discount_amount: 0,
            final_amount: total,
            payment_plan: [],
            currency: getCurrencySymbol(initialCurrencyType, initialSubCurrency),
            archival_research_fee: 0,
          };
          console.log('ContractPage: Setting default pricing with currency:', defaultPricing);
          setCustomPricing(defaultPricing);
        }

        // Load client inputs if available (for signed contracts)
        if (contractData.client_inputs) {
          console.log('ContractPage: Loading client inputs:', contractData.client_inputs);
          setClientInputs(contractData.client_inputs);
        }

        // If contract is signed, display filled-in content
        if (contractData.signed_at) {
          // Contract is signed, displaying filled-in content
        }

        // Set loading to false after contract is loaded AND template is set
        // For contractId-only routes: if we tried to fetch client, it should be loaded by now (or failed)
        // For leadNumber routes: client is loaded separately in fetchClient useEffect
        // Only set loading to false if we don't need to wait for client, or if client is already loaded
        // Use setTimeout to ensure template state update has been processed before checking for it
        if (leadNumber || clientLoaded || client) {
          setTimeout(() => setLoading(false), 0);
        } else if (!leadNumber && !contractData.client_id) {
          // No client needed, set loading to false
          setTimeout(() => setLoading(false), 0);
        }

      } catch (error) {
        console.error('Error in fetchContract:', error);
        setLoading(false);
      }
    };

    // Fetch contract if we have either leadNumber or contractId
    if (leadNumber || contractId) {
      console.log('ContractPage: Starting fetchContract with:', { leadNumber, contractId });
      fetchContract();
    } else {
      console.log('ContractPage: No leadNumber or contractId, setting loading to false');
      setLoading(false);
    }
  }, [leadNumber, contractId]);

  // Fetch languages when modal opens
  useEffect(() => {
    if (showChangeTemplateModal) {
      const fetchLanguages = async () => {
        try {
          const { data, error } = await supabase
            .from('misc_language')
            .select('id, name')
            .order('name', { ascending: true });

          if (error) throw error;
          setAvailableLanguages(data || []);
        } catch (error) {
          console.error('Error fetching languages:', error);
        }
      };

      fetchLanguages();
    }
  }, [showChangeTemplateModal]);

  // Fetch templates when modal opens
  useEffect(() => {
    if (showChangeTemplateModal) {
      const fetchTemplates = async () => {
        try {
          const [newTemplatesResult, legacyTemplatesResult] = await Promise.all([
            supabase
              .from('contract_templates')
              .select('id, name, content, active, language_id')
              .eq('active', true)
              .order('name', { ascending: true }),
            supabase
              .from('misc_contracttemplate')
              .select('id, name, content, active, language_id')
              .order('name', { ascending: true })
          ]);

          const allTemplates: any[] = [];

          if (newTemplatesResult.data) {
            allTemplates.push(...newTemplatesResult.data.map((t: any) => ({ ...t, id: String(t.id) })));
          }

          if (legacyTemplatesResult.data) {
            const activeLegacy = legacyTemplatesResult.data.filter((t: any) =>
              t.active === true || t.active === 't' || t.active === 1
            );
            allTemplates.push(...activeLegacy.map((t: any) => ({ ...t, id: String(t.id) })));
          }

          setAvailableTemplates(allTemplates);
        } catch (error) {
          console.error('Error fetching templates:', error);
        }
      };

      fetchTemplates();
    }
  }, [showChangeTemplateModal]);

  // Handle template change
  const handleTemplateChange = async (newTemplateId: string) => {
    if (!contract || !contractId) return;

    try {
      // Check if the new template is a legacy template
      const isLegacyTemplate = !isNaN(Number(newTemplateId)) || newTemplateId.startsWith('legacy_');

      // Load the chosen template body and snapshot it onto this contract only.
      let fullTemplate: any = null;
      if (isLegacyTemplate) {
        const templateId = newTemplateId.toString().replace('legacy_', '');
        const { data } = await supabase
          .from('misc_contracttemplate')
          .select('*')
          .eq('id', templateId)
          .single();
        fullTemplate = data;
      } else {
        const { data } = await supabase
          .from('contract_templates')
          .select('*')
          .eq('id', newTemplateId)
          .single();
        fullTemplate = data;
      }

      const contentSnapshot = cloneContractContent(fullTemplate?.content ?? null);
      let processedSnapshot = contentSnapshot;
      if (contentSnapshot) {
        const normalizedSnapshot = normalizeTiptapContent(contentSnapshot);
        processedSnapshot = normalizedSnapshot && normalizedSnapshot.type === 'doc'
          ? preprocessTemplatePlaceholders(normalizedSnapshot)
          : normalizedSnapshot;
      }

      // Prepare update data
      const updateData: any = {
        custom_content: processedSnapshot,
      };

      if (isLegacyTemplate) {
        // For legacy templates, set template_id to NULL and store ID in custom_pricing.legacy_template_id
        updateData.template_id = null;

        // Update custom_pricing to include legacy_template_id
        const currentCustomPricing = contract.custom_pricing || {};
        updateData.custom_pricing = {
          ...currentCustomPricing,
          legacy_template_id: newTemplateId.toString().replace('legacy_', '')
        };
      } else {
        // For new templates (UUID), set template_id to the UUID and remove legacy_template_id
        updateData.template_id = newTemplateId;

        // Remove legacy_template_id from custom_pricing if it exists
        const currentCustomPricing = contract.custom_pricing || {};
        const { legacy_template_id, ...restCustomPricing } = currentCustomPricing;
        updateData.custom_pricing = restCustomPricing;
      }

      // Update contract in database
      console.log('🔄 Updating contract template in database:', { contractId, updateData });
      const { error } = await supabase
        .from('contracts')
        .update(updateData)
        .eq('id', contractId);

      if (error) {
        console.error('❌ Error updating contract template:', error);
        throw error;
      }
      console.log('✅ Contract template updated successfully in database');

      // Fetch updated contract with template
      const { data: updatedContractData, error: fetchError } = await supabase
        .from('contracts')
        .select('*, contract_templates(*)')
        .eq('id', contractId)
        .single();

      if (fetchError) {
        console.error('❌ Error fetching updated contract:', fetchError);
        throw fetchError;
      }
      console.log('✅ Fetched updated contract:', {
        template_id: updatedContractData.template_id,
        legacy_template_id: updatedContractData.custom_pricing?.legacy_template_id,
        has_custom_content: !!updatedContractData.custom_content
      });

      if (fullTemplate) {
          const processedTemplate = {
            ...fullTemplate,
            content: processedSnapshot
          };

          setTemplate(processedTemplate);

          const updatedContract = {
            ...updatedContractData,
            custom_content: processedSnapshot,
          };
          setContract(updatedContract);

          // Update editor content from the isolated, preprocessed snapshot
          if (editor && processedSnapshot) {
            try {
              editor.commands.setContent(processedSnapshot as any);
            } catch (error) {
              console.error('❌ Error setting editor content after template change:', error);
              editor.commands.setContent({ type: 'doc', content: [] });
            }
          }

          // Force re-render
          setRenderKey(prev => prev + 1);
      } else {
        // If template not found, still update contract state
        setContract(updatedContractData);
      }

      setShowChangeTemplateModal(false);
      setTemplateSearchQuery('');
      setTemplateLanguageFilter(null);
    } catch (error) {
      console.error('Error changing template:', error);
      alert('Failed to change template');
    }
  };

  // Set loading to false when both contract and client are loaded (for contractId-only routes)
  useEffect(() => {
    if (contract && !leadNumber) {
      // For contractId-only routes, we need both contract and client before setting loading to false
      if (client || !contract.client_id || contract.employee_id || contract.external_firm_id || isNonClientContractMode) {
        // Client is loaded, or contract doesn't require a client / is employee contract
        if (loading) {
          console.log('ContractPage: Contract and client ready, setting loading to false');
          setLoading(false);
        }
      }
    } else if (contract && leadNumber && client) {
      // For leadNumber routes, both contract and client are loaded
      if (loading) {
        console.log('ContractPage: Contract and client ready (leadNumber route), setting loading to false');
        setLoading(false);
      }
    }
  }, [contract, client, leadNumber, loading, isNonClientContractMode]);

  // Auto-refresh signed contracts to ensure we have the latest filled-in content
  useEffect(() => {
    if (contract && contract.status === 'signed' && !loading) {
      // Only refresh once when the contract is first loaded as signed
      const timer = setTimeout(() => {
        handleRefreshContract();
      }, 1000);

      return () => clearTimeout(timer);
    }
  }, [contract?.id]); // Only depend on contract ID, not status or loading

  // Update editor content when switching between edit/view modes
  useEffect(() => {
    if (!editor || !contract || !template) return;

    if (aiContentPendingRef.current && editing) {
      const pending = aiContentPendingRef.current;
      aiContentPendingRef.current = null;
      editor.commands.setContent(pending.doc);
      setAiReviewNotes(pending.notes);
      setShowAiReviewPanel(true);
      editor.setEditable(true);
      lastEditingStateRef.current = editing;
      suppressEditorSyncRef.current = true;
      lastContentHashRef.current = `ai-${Date.now()}`;
      recheckFeePolicyFromEditor();
      if (pending.beforeText != null && pending.afterText != null) {
        window.setTimeout(() => {
          applyAiChangeHighlights(pending.beforeText || '', pending.afterText || '');
        }, 80);
      }
      return;
    }

    if (suppressEditorSyncRef.current) {
      suppressEditorSyncRef.current = false;
      return;
    }

    // Draft employee contracts follow the live admin template; signed/client contracts keep custom_content.
    let content = resolveContractBodyContent(contract, template);

    // If using custom_content, ensure it's preprocessed to add IDs to placeholders
    if (content && contract.custom_content) {
      // Check if content has generic placeholders without IDs
      const contentStr = JSON.stringify(content);
      const hasGenericText = /\{\{text\}\}/.test(contentStr);
      const hasGenericSig = /\{\{signature\}\}/.test(contentStr);
      const hasEscapedFieldHtml = contentStr.includes('text-field-placeholder') || contentStr.includes('signature-placeholder');

      if (hasGenericText || hasGenericSig || hasEscapedFieldHtml) {
        console.log('🔧 Custom content has generic placeholders, preprocessing...');
        content = preprocessTemplatePlaceholders(content);
      }
    } else if (content && !contract.custom_content) {
      content = preprocessTemplatePlaceholders(content);
    }

    if (!content) return;

    // Create a hash of the content and dependencies to detect actual changes
    // Only include fields that affect the processed content
    const contentHash = JSON.stringify({
      contentSource: JSON.stringify(content),
      customPricingHash: customPricing ? JSON.stringify({
        applicant_count: customPricing.applicant_count,
        total_amount: customPricing.total_amount,
        final_amount: customPricing.final_amount,
        discount_percentage: customPricing.discount_percentage,
        discount_amount: customPricing.discount_amount,
        currency: customPricing.currency,
        pricing_tiers: customPricing.pricing_tiers,
        payment_plan: customPricing.payment_plan,
      }) : null,
      clientHash: client ? JSON.stringify({
        name: client.name,
        email: client.email,
        phone: client.phone,
        mobile: client.mobile,
      }) : null,
      contractHash: contract ? JSON.stringify({
        contact_name: contract.contact_name,
        contact_email: contract.contact_email,
        contact_phone: contract.contact_phone,
        contact_mobile: contract.contact_mobile,
        employee_id: contract.employee_id,
        status: contract.status,
      }) : null,
      editing,
      renderKey,
    });

    // Only update if content hash changed or editing state changed
    const contentChanged = lastContentHashRef.current !== contentHash;
    const editingChanged = lastEditingStateRef.current !== editing;
    const sourceContentKey = JSON.stringify(content);
    const pricingKey = customPricing
      ? JSON.stringify({
          applicant_count: customPricing.applicant_count,
          total_amount: customPricing.total_amount,
          final_amount: customPricing.final_amount,
          discount_percentage: customPricing.discount_percentage,
          discount_amount: customPricing.discount_amount,
          currency: customPricing.currency,
          pricing_tiers: customPricing.pricing_tiers,
          payment_plan: customPricing.payment_plan,
        })
      : '';

    // Keep the live draft and undo/redo history while the user is editing.
    if (editing && lastEditingStateRef.current && !editingChanged) {
      const sourceChanged = lastEditSourceRef.current !== sourceContentKey;
      const livePricingChanged = lastEditPricingRef.current !== pricingKey;
      if (!sourceChanged && !livePricingChanged) {
        editor.setEditable(true);
        lastContentHashRef.current = contentHash;
        return;
      }
    }

    // If we're in edit mode and content hasn't changed, don't update (preserve user edits)
    // BUT: if customPricing changed, we should update placeholders even in edit mode
    let pricingChanged = false;
    if (customPricing && lastContentHashRef.current) {
      try {
        const lastHash = JSON.parse(lastContentHashRef.current);
        const currentPricingHash = JSON.stringify({
          applicant_count: customPricing.applicant_count,
          total_amount: customPricing.total_amount,
          final_amount: customPricing.final_amount,
          discount_percentage: customPricing.discount_percentage,
          discount_amount: customPricing.discount_amount,
          currency: customPricing.currency,
          pricing_tiers: customPricing.pricing_tiers,
          payment_plan: customPricing.payment_plan,
        });
        pricingChanged = lastHash.customPricingHash !== currentPricingHash;
      } catch (e) {
        // If parsing fails, assume pricing changed
        pricingChanged = true;
      }
    }

    // In readonly mode, always update when pricing changes (including payment plan)
    // In edit mode, only update if pricing changed (to update placeholders) or content changed
    if (editing && !contentChanged && !pricingChanged) {
      // Only update editability if it changed
      if (editingChanged) {
        editor.setEditable(editing);
        lastEditingStateRef.current = editing;
      }
      return;
    }

    // If content hasn't changed and editing state hasn't changed and pricing hasn't changed, skip update
    // BUT: if pricing changed (including payment plan), we need to update even if content source didn't change
    if (!contentChanged && !editingChanged && !pricingChanged) {
      return;
    }

    console.log('🎯 Editor content effect triggered:', { editing, contentChanged, editingChanged });

    // Process the content
    let processedContent = normalizeTiptapContent(content);
    processedContent = JSON.parse(JSON.stringify(processedContent)); // Deep clone

    if (customPricing && client) {
      // Replace pricing and other placeholders but keep {{text}} and {{signature}} for the custom renderer
      processedContent = fillPlaceholdersInTiptapContent(processedContent, customPricing, client, contract, editing, { current: 0 });
    }

    // Clean up any empty nodes
    processedContent = cleanTiptapContent(processedContent);

    // Final validation before setting content
    if (!processedContent || processedContent.type !== 'doc') {
      console.error('❌ Invalid content after processing, resetting to empty doc. Content:', processedContent);
      processedContent = { type: 'doc', content: [] };
    }

    // Set content if it changed OR if pricing changed (including payment plan)
    // Always update when pricing changes to update placeholders, even in edit mode
    // This ensures payment plan rows update automatically when changed in the side panel
    if (contentChanged || pricingChanged) {
      console.log('🎯 Setting processed content:', { contentChanged, pricingChanged, editing, hasCustomContent: !!contract.custom_content });
      try {
        editor.commands.setContent(processedContent);
        lastContentHashRef.current = contentHash;
        lastEditSourceRef.current = sourceContentKey;
        lastEditPricingRef.current = pricingKey;
      } catch (error) {
        console.error('❌ Error setting editor content:', error);
        console.error('❌ Content that failed:', processedContent);
        editor.commands.setContent({ type: 'doc', content: [] });
        lastContentHashRef.current = JSON.stringify({ content: 'empty' });
      }
    }

    // Set editability
    editor.setEditable(editing);
    lastEditingStateRef.current = editing;
  }, [editing, editor, contract, template, customPricing, client, renderKey, applyAiChangeHighlights, recheckFeePolicyFromEditor]);

  // No need to track editor updates - let TipTap handle it naturally

  // Save handler for edited contract
  const handleSaveEdit = async () => {
    if (!editor || !contract) return;
    const content = editor.getJSON();
    setAiRemarksInput('');

    // Debug: Log the content structure to verify paragraphs are present
    console.log('💾 Saving content:', JSON.stringify(content, null, 2));
    const paragraphCount = content?.content?.filter((node: any) => node.type === 'paragraph').length || 0;
    console.log(`📝 Paragraph count in saved content: ${paragraphCount}`);

    // Always persist body on this contract instance — never write to admin templates from here.
    const { error } = await supabase
      .from('contracts')
      .update({ custom_content: content })
      .eq('id', contract.id);

    if (error) {
      console.error('Error saving contract:', error);
      toast.error('Failed to save contract');
      return;
    }

    // Update local contract state to reflect saved content
    setContract((prev: any) => prev ? { ...prev, custom_content: content } : prev);
    setEditing(false);
    clearContractHighlights();
    // Keep AI review panel open; do not force edit mode while it is open.

    // Force re-render to show saved content
    setRenderKey(prev => prev + 1);
    toast.success('Contract saved');
  };

  const handleDiscardEdit = async () => {
    setEditing(false);
    clearContractHighlights();
    if (contract?.id && editor) {
      const { data: contractData } = await supabase
        .from('contracts')
        .select('*, contract_templates(*)')
        .eq('id', contract.id)
        .single();
      if (contractData) {
        setContract(contractData);
        if (contractData.contract_templates) {
          setTemplate(contractData.contract_templates);
        }
        setRenderKey((prev) => prev + 1);
      }
    }
  };

  const getCurrentContractSource = useCallback((): unknown => {
    if (editing && editor) return editor.getJSON();
    return resolveContractBodyContent(contract, template);
  }, [contract, template, editing, editor]);

  const handleImproveContractWithAi = async () => {
    if (!editor || !client || !contract || improvingContract || aiChatLoading) return;
    const contractStatus = contractStatuses[contract.id]?.status || contract.status;
    if (contractStatus === 'signed') {
      toast.error('Signed contracts cannot be edited');
      return;
    }

    const originalContent = getCurrentContractSource();
    const currentContractText = tiptapJsonToAiText(originalContent);
    if (!currentContractText) {
      toast.error('Contract is empty — add content before using AI improvement');
      return;
    }

    setImprovingContract(true);
    setAiReviewNotes(null);
    setAiReviewChatMessages([]);
    setAiThinkingText(null);
    if (editing) {
      setShowAiReviewPanel(true);
    }
    try {
      const summaries = await fetchLeadMeetingSummaries(client);
      const meetingSummaries = formatMeetingSummariesForAi(summaries);
      lastMeetingSummariesRef.current = meetingSummaries;
      if (!meetingSummaries) {
        toast('No meeting summaries found — improving contract from current text only', { icon: 'ℹ️' });
      }

      const { improvedContractText, changeSummary } = await improveContractWithMeetingSummaries(
        {
          leadId: client.id,
          clientName: client.name,
          leadNumber: renderLeadNumber(),
          currentContractText,
          meetingSummaries,
          feeAgreementInstruction: isNonClientContractMode ? null : (await loadContractAiContext()).instruction,
        },
        setAiThinkingText,
      );

      const improvedDoc = aiTextToTiptapDoc(improvedContractText, originalContent);

      if (editing) {
        editor.commands.setContent(improvedDoc);
        setAiReviewNotes(
          formatAiChangeReviewContent(currentContractText, improvedContractText, {
            summary: changeSummary,
          }),
        );
        setShowAiReviewPanel(true);
        setAiRemarksInput('');
        editor.setEditable(true);
        suppressEditorSyncRef.current = true;
        lastContentHashRef.current = `ai-${Date.now()}`;
        recheckFeePolicyFromEditor();
        window.setTimeout(() => {
          applyAiChangeHighlights(currentContractText, improvedContractText);
        }, 80);
      } else {
        aiContentPendingRef.current = {
          doc: improvedDoc,
          notes: formatAiChangeReviewContent(currentContractText, improvedContractText, {
            summary: changeSummary,
          }),
          beforeText: currentContractText,
          afterText: improvedContractText,
        };
        setEditing(true);
      }

      toast.success('Contract improved with AI — review and request changes in the panel');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI contract improvement failed');
    } finally {
      setImprovingContract(false);
      setAiThinkingText(null);
    }
  };

  const handleApplyAiRemarks = async (remarksOverride?: string, visibleMessage?: string) => {
    if (!editor || !client || !contract || aiChatLoading || improvingContract) return;
    const remarks = (remarksOverride ?? aiRemarksInput).trim();
    if (!remarks) {
      toast.error('Please enter a question or change request');
      return;
    }

    if (!editing) {
      setEditing(true);
      editor.setEditable(true);
    }
    const scopedText = chatScopeSelection?.text?.trim() || '';
    const scopedRemarks = scopedText
      ? [
          'The lawyer highlighted one contract section. Change ONLY that section; keep every other part of the contract identical, including all [[B]], [[I]], [[U]], [[S]], [[FS:...]], and [[FF:...]] markers outside the section.',
          '',
          '--- HIGHLIGHTED SECTION (exact text) ---',
          scopedText,
          '--- END HIGHLIGHTED SECTION ---',
          '',
          `Request: ${remarks}`,
        ].join('\n')
      : remarks;
    const userMessage: ContractAiReviewMessage = {
      role: 'user',
      content: visibleMessage?.trim()
        || (scopedText ? `${remarks}\n\n(Scoped to highlighted section)` : remarks),
    };
    setAiReviewChatMessages((prev) => [...prev, userMessage]);
    setAiRemarksInput('');

    const originalContent = editor.getJSON();
    const currentContractText = tiptapJsonToAiText(originalContent);
    if (!currentContractText) {
      toast.error('Contract is empty');
      return;
    }

    setAiChatLoading(true);
    setAiThinkingText(null);
    try {
      const meetingSummaries = (lastMeetingSummariesRef.current || '').slice(0, 2500);
      const chatHistory = [...aiReviewChatMessages, userMessage]
        .slice(-4)
        .map((row) => ({
          role: row.role,
          content: row.content.slice(0, 600),
        }));
      const result = await sendContractAiChatMessage(
        {
          leadId: client.id,
          clientName: client.name,
          leadNumber: renderLeadNumber(),
          currentContractText,
          meetingSummaries,
          userRemarks: scopedRemarks,
          chatHistory,
          feeAgreementInstruction: isNonClientContractMode ? null : (await loadContractAiContext()).instruction,
        },
        setAiThinkingText,
      );

      if (result.intent === 'question') {
        setAiReviewChatMessages((prev) => [
          ...prev,
          { role: 'assistant', content: result.answer, kind: 'answer' },
        ]);
      } else {
        const improvedContractText = applyContractAiEditResult(currentContractText, result);
        const improvedDoc = aiTextToTiptapDoc(improvedContractText, originalContent);
        editor.commands.setContent(improvedDoc);
        setAiReviewChatMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: formatAiChangeReviewContent(currentContractText, improvedContractText, {
              summary: result.changeSummary,
              patch:
                result.editKind && result.editKind !== 'full'
                  ? {
                      editKind: result.editKind,
                      text: result.editText,
                      find: result.editFind,
                    }
                  : undefined,
            }),
            kind: 'change',
          },
        ]);
        suppressEditorSyncRef.current = true;
        lastContentHashRef.current = `ai-${Date.now()}`;
        recheckFeePolicyFromEditor();
        window.setTimeout(() => {
          applyAiChangeHighlights(currentContractText, improvedContractText);
        }, 80);
        toast.success('Contract updated with your changes');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setAiChatLoading(false);
      setAiThinkingText(null);
    }
  };

  const fixSingleFeePolicy = async (policyId: string) => {
    if (!editor || !client || !contract || aiChatLoading || improvingContract) return;
    const item = feePolicyProof?.items.find((row) => row.id === policyId);
    if (!item) {
      toast('Policies are still checking — try again in a moment.');
      return;
    }
    if (item.present) {
      toast.success('This policy is already covered.');
      clearContractHighlights();
      return;
    }
    setShowAiReviewPanel(true);
    if (!editing) {
      setEditing(true);
      editor.setEditable(true);
    }
    clearContractHighlights();
    await handleApplyAiRemarks(
      feeAgreementInsertPrompt([item]),
      `Fix policy: ${item.title}`,
    );
  };

  const handleOpenAiReviewPanel = async () => {
    if (!editor || !client || !contract) return;
    const contractStatus = contractStatuses[contract.id]?.status || contract.status;
    if (contractStatus === 'signed') {
      toast.error('Signed contracts cannot be edited');
      return;
    }
    if (!editing) {
      setEditing(true);
    }
    setShowAiReviewPanel(true);
    if (!isNonClientContractMode && editor) {
      const text = tiptapJsonToAiText(editor.getJSON());
      if (text.trim()) void refreshFeePolicy(text).catch(() => {});
    }
    if (!lastMeetingSummariesRef.current) {
      try {
        const summaries = await fetchLeadMeetingSummaries(client);
        lastMeetingSummariesRef.current = formatMeetingSummariesForAi(summaries);
      } catch {
        // Remarks can still be sent without meeting summaries
      }
    }
  };

  // Update contract.custom_pricing in DB and local state, and refresh contract content
  const updateCustomPricing = useCallback(async (updates: any) => {
    if (!contract) {
      console.error('updateCustomPricing: No contract available');
      return;
    }

    // Compute new pricing first
    setCustomPricing((currentPricing: any) => {
      const newPricing = { ...currentPricing, ...updates };

      // If payment_plan is being updated, ensure it's properly formatted
      if (updates.payment_plan) {
        newPricing.payment_plan = updates.payment_plan.map((row: any, index: number) => ({
          ...row,
          payment_order: row.payment_order || row.due_date || (row.label || `Payment ${index + 1}`),
          notes: row.notes || '',
        }));
      }

      // Save to database immediately with the computed value
      const updatePayload: any = {
        custom_pricing: newPricing,
        total_amount: newPricing.total_amount,
        applicant_count: newPricing.applicant_count,
      };

      console.log('💾 Saving payment plan to database:', updatePayload.custom_pricing?.payment_plan);

      // Perform async database update outside of state setter
      (async () => {
        try {
          const { error } = await supabase.from('contracts').update(updatePayload).eq('id', contract.id);
          if (error) {
            console.error('❌ Error updating custom_pricing in database:', error);
            console.error('❌ Failed payload:', JSON.stringify(updatePayload, null, 2));
            alert('Failed to save payment plan changes. Please try again.');
          } else {
            console.log('✅ Successfully saved custom_pricing to database');
            console.log('✅ Payment plan saved:', JSON.stringify(newPricing.payment_plan, null, 2));
            // Update contract state to reflect the saved data
            setContract((prev: any) => ({ ...prev, custom_pricing: newPricing }));
          }
        } catch (err: any) {
          console.error('❌ Exception while updating custom_pricing:', err);
          alert('Failed to save payment plan changes. Please try again.');
        }
      })();

      return newPricing;
    });

    setRenderKey(prev => prev + 1); // Force re-render of readonly view

    // Force editor content refresh when payment plan changes
    // Reset content hash to ensure useEffect detects the change
    if (updates.payment_plan) {
      lastContentHashRef.current = '';
    }
  }, [contract]);

  // Ensure applicant_count is at least 1 after loading contract/customPricing
  useEffect(() => {
    if (customPricing && (!customPricing.applicant_count || customPricing.applicant_count < 1)) {
      const updated = { ...customPricing, applicant_count: 1 };
      setCustomPricing(updated);
      if (contract) {
        supabase.from('contracts').update({ custom_pricing: updated }).eq('id', contract.id);
      }
    }
    // IMPORTANT: Never auto-generate a payment plan.
  }, [customPricing, contract]);

  // Ensure total_amount and pricing fields are always saved to DB after customPricing is initialized
  useEffect(() => {
    if (!contract || !customPricing) return;
    const dbTotal = contract.custom_pricing?.total_amount;
    const localTotal = customPricing.total_amount;
    if (typeof localTotal === 'number' && localTotal > 0 && localTotal !== dbTotal) {
      supabase.from('contracts').update({ custom_pricing: customPricing }).eq('id', contract.id);
    }
  }, [contract, customPricing]);

  // When initializing or updating customPricing, DO NOT auto-generate payment plans.
  useEffect(() => {
    if (!customPricing) return;
    return;

    const archivalFee = customPricing.archival_research_fee || 0;
    const totalAmount = customPricing.total_amount || 0;
    const discountAmount = customPricing?.discount_amount || 0;
    const currency = customPricing?.currency || '₪';
    const isIsraeli = currency === '₪' || currency === 'ILS' || currency === 'NIS';

    // Always recalculate payment plan when final amount changes
    // This ensures payment plan amounts update automatically when total_amount, discount, or currency changes
    const currentPaymentPlan = customPricing.payment_plan || [];

    // Calculate the discounted base total (for payment plan calculations)
    const discountedBaseTotal = totalAmount - discountAmount;

    // If payment plan exists, recalculate amounts based on percentages
    // Otherwise, build a new payment plan structure
    let basicPaymentPlan;
    if (currentPaymentPlan.length > 0) {
      // Use existing payment plan structure but recalculate amounts
      basicPaymentPlan = currentPaymentPlan.map((row: any) => ({
        percent: row.percent || row.due_percent || 0,
        due_date: row.due_date || null,
        label: row.label || row.payment_order || 'Payment',
        payment_order: row.payment_order || row.label || 'Payment',
        notes: row.notes || '',
      }));
    } else {
      // Build new payment plan structure
      basicPaymentPlan = buildPaymentPlan(totalAmount, archivalFee);
    }

    // Calculate total percentage to ensure proper distribution
    const totalPercent = basicPaymentPlan.reduce((sum: number, p: any) => sum + Number(p.percent || 0), 0) || 100;

    // Update each payment to show value + VAT only if there's VAT
    const paymentPlan = basicPaymentPlan.map((payment: any, idx: number) => {
      if (payment.label === 'Archival Research' || payment.payment_order === 'Archival Research') {
        // Archival fee is separate and doesn't get recalculated
        return {
          ...payment,
          value: archivalFee.toString(),
          payment_order: payment.payment_order || payment.label || 'Archival Research',
          notes: payment.notes || '',
        };
      } else {
        // Calculate the base value for this percentage based on discounted total
        // Use the percentage ratio to distribute the discounted amount
        const baseValueForThisPercent = Math.round((discountedBaseTotal * Number(payment.percent || 0)) / totalPercent);
        const vatForThisPercent = isIsraeli ? Math.round((baseValueForThisPercent * 0.18 * 100) / 100) : 0;

        // Ensure last payment is marked as "Final Payment"
        const isLastPayment = idx === basicPaymentPlan.length - 1;
        const paymentOrder = isLastPayment ? 'Final Payment' : (payment.payment_order || payment.label || payment.due_date || 'Payment');

        return {
          ...payment,
          percent: payment.percent || 0,
          value: (vatIncluded && isIsraeli && vatForThisPercent > 0) ? `${baseValueForThisPercent} + ${vatForThisPercent}` : baseValueForThisPercent.toString(),
          payment_order: paymentOrder,
          notes: payment.notes || '',
        };
      }
    });

    // Intentionally disabled: never auto-generate or mutate payment plan from contract inputs.
  }, [customPricing?.total_amount, customPricing?.discount_amount, customPricing?.archival_research_fee, contract?.client_country, customPricing?.currency, customPricing?._forceVatCalculation, vatIncluded, currencyType]);

  // NOTE: VAT/payment-plan automation disabled intentionally.

  // Discount options
  const discountOptions = [0, 5, 10, 15, 20];

  // Helper function to get tier key based on applicant count
  const getCurrentTierKey = (count: number) => {
    if (count === 1) return '1';
    if (count === 2) return '2';
    if (count === 3) return '3';
    if (count >= 4 && count <= 7) return '4-7';
    if (count >= 8 && count <= 9) return '8-9';
    if (count >= 10 && count <= 15) return '10-15';
    return '16+';
  };

  // Update applicant count and recalculate pricing
  const handleApplicantCountChange = (newCount: number) => {
    if (!customPricing || !customPricing.pricing_tiers) return;

    // Get the correct tier for this applicant count
    const tierKey = getCurrentTierKey(newCount);
    const pricePerApplicant = customPricing.pricing_tiers[tierKey] || 0;
    const total = pricePerApplicant * newCount;
    const discount = Number(customPricing.discount_percentage) || 0;
    const discountAmount = Math.round(total * (discount / 100));
    const finalAmount = total - discountAmount;

    // Calculate final amount with VAT for payment plan calculations
    const archivalFee = customPricing?.archival_research_fee || 0;
    const baseTotal = total + archivalFee;
    const currency = customPricing?.currency || '₪';
    const isIsraeli = currency === '₪' || currency === 'ILS' || currency === 'NIS';

    // Calculate VAT on the discounted amount (baseTotal - discountAmount)
    const discountedBaseTotal = baseTotal - discountAmount;
    const vatAmount = isIsraeli ? Math.round(discountedBaseTotal * 0.18 * 100) / 100 : 0;
    const finalAmountWithVat = discountedBaseTotal + vatAmount;

    // Recalculate payment plan amounts - each payment should show "value + VAT" only if there's VAT
    let paymentPlan = customPricing.payment_plan || [];
    if (paymentPlan.length > 0) {
      const totalPercent = paymentPlan.reduce((sum: number, row: any) => sum + Number(row.percent), 0) || 1;
      paymentPlan = paymentPlan.map((row: any) => {
        // Calculate the base value for this percentage (based on discounted amount)
        const baseValueForThisPercent = Math.round((discountedBaseTotal * Number(row.percent)) / totalPercent);
        // Calculate the VAT for this percentage
        const vatForThisPercent = isIsraeli ? Math.round((baseValueForThisPercent * 0.18 * 100) / 100) : 0;
        // The amount field should show "value + VAT" format only if there's VAT, otherwise just the value
        return {
          ...row,
          value: isIsraeli && vatForThisPercent > 0 ? `${baseValueForThisPercent} + ${vatForThisPercent}` : baseValueForThisPercent.toString(),
        };
      });
    }

    updateCustomPricing({
      applicant_count: newCount,
      total_amount: total,
      discount_amount: discountAmount,
      final_amount: finalAmount,
      payment_plan: paymentPlan,
    });
  };

  // Update price for a specific tier
  const handleTierPriceChange = (tierKey: string, newPrice: number) => {
    if (!customPricing || !customPricing.pricing_tiers) return;

    const newPricingTiers: { [key: string]: number } = {
      ...customPricing.pricing_tiers,
      [tierKey]: newPrice
    };

    // Check if this tier affects the current applicant count
    const currentTierKey = getCurrentTierKey(customPricing.applicant_count);
    if (tierKey === currentTierKey) {
      const total = newPrice * customPricing.applicant_count;
      const discount = Number(customPricing.discount_percentage) || 0;
      const discountAmount = Math.round(total * (discount / 100));
      const finalAmount = total - discountAmount;

      // Calculate final amount with VAT for payment plan calculations
      const archivalFee = customPricing?.archival_research_fee || 0;
      const baseTotal = total + archivalFee;
      const isIsraeli = contract?.client_country === '₪' || customPricing?.currency === '₪';

      // Calculate VAT on the discounted amount (baseTotal - discountAmount)
      const discountedBaseTotal = baseTotal - discountAmount;
      const vatAmount = isIsraeli ? Math.round(discountedBaseTotal * 0.18 * 100) / 100 : 0;
      const finalAmountWithVat = discountedBaseTotal + vatAmount;

      // Recalculate payment plan amounts - each payment should show "value + VAT" only if there's VAT
      let paymentPlan = customPricing.payment_plan || [];
      if (paymentPlan.length > 0) {
        const totalPercent = paymentPlan.reduce((sum: number, row: any) => sum + Number(row.percent), 0) || 1;
        paymentPlan = paymentPlan.map((row: any) => {
          // Calculate the base value for this percentage (based on discounted amount)
          const baseValueForThisPercent = Math.round((discountedBaseTotal * Number(row.percent)) / totalPercent);
          // Calculate the VAT for this percentage
          const vatForThisPercent = isIsraeli ? Math.round((baseValueForThisPercent * 0.18 * 100) / 100) : 0;
          // The amount field should show "value + VAT" format only if there's VAT, otherwise just the value
          return {
            ...row,
            value: isIsraeli && vatForThisPercent > 0 ? `${baseValueForThisPercent} + ${vatForThisPercent}` : baseValueForThisPercent.toString(),
          };
        });
      }

      updateCustomPricing({
        pricing_tiers: newPricingTiers,
        total_amount: total,
        discount_amount: discountAmount,
        final_amount: finalAmount,
        payment_plan: paymentPlan,
      });
    } else {
      updateCustomPricing({
        pricing_tiers: newPricingTiers,
      });
    }
  };

  // Payment plan editor helpers
  const handlePaymentPlanChange = (idx: number, field: string, value: any) => {
    const newPlan = [...(customPricing.payment_plan || [])];
    newPlan[idx] = { ...newPlan[idx], [field]: value };

    // Calculate the correct final amount including VAT
    const archivalFee = customPricing?.archival_research_fee || 0;
    const baseTotal = (customPricing?.total_amount || 0) + archivalFee;
    const isIsraeli = contract?.client_country === '₪' || customPricing?.currency === '₪';
    const discountAmount = customPricing?.discount_amount || 0;

    // Calculate VAT on the discounted amount (baseTotal - discountAmount)
    const discountedBaseTotal = baseTotal - discountAmount;
    const vatAmount = isIsraeli ? Math.round(discountedBaseTotal * 0.18 * 100) / 100 : 0;
    const finalAmountWithVat = discountedBaseTotal + vatAmount;

    // If changing value (amount), recalculate percentage
    if (field === 'value') {
      // Parse the value string to extract the total amount
      let totalValue = 0;
      if (typeof value === 'string' && value.includes('+')) {
        // Extract numbers from "value + vat" format
        const parts = value.split('+').map(part => parseFloat(part.trim()) || 0);
        totalValue = parts.reduce((sum, part) => sum + part, 0);
      } else {
        totalValue = parseFloat(value) || 0;
      }
      newPlan[idx].percent = finalAmountWithVat > 0 ? Math.round((totalValue / finalAmountWithVat) * 100) : 0;
    }
    // If changing percentage, recalculate value (amount) - this should show "value + VAT" only if there's VAT
    else if (field === 'percent') {
      // Calculate the base value for this percentage (based on discounted amount)
      const baseValueForThisPercent = Math.round((discountedBaseTotal * value) / 100);
      // Calculate the VAT for this percentage
      const vatForThisPercent = isIsraeli ? Math.round((baseValueForThisPercent * 0.18 * 100) / 100) : 0;
      // The amount field should show "value + VAT" format only if there's VAT, otherwise just the value
      newPlan[idx].value = isIsraeli && vatForThisPercent > 0 ? `${baseValueForThisPercent} + ${vatForThisPercent}` : baseValueForThisPercent.toString();
    }

    updateCustomPricing({ payment_plan: newPlan });
  };

  const handleAddPaymentRow = () => {
    const currentPlan = customPricing.payment_plan || [];
    const newPlan = [
      ...currentPlan,
      {
        percent: 0,
        due_date: '',
        value: 0,
        payment_order: `Payment ${currentPlan.length + 1}`,
        notes: '',
        label: `Payment ${currentPlan.length + 1}`,
      },
    ];
    updateCustomPricing({ payment_plan: newPlan });
  };

  const handleDeletePaymentRow = (idx: number) => {
    const newPlan = (customPricing.payment_plan || []).filter((_: any, i: number) => i !== idx);
    updateCustomPricing({ payment_plan: newPlan });
  };

  // Handle contract signing
  const handleSignContract = async () => {
    try {
      // Fetch the latest contract from the DB to get the freshest custom_pricing
      const { data: freshContract, error: fetchError } = await supabase
        .from('contracts')
        .select('*')
        .eq('id', contract.id)
        .single();
      if (fetchError) throw fetchError;
      const latestPricing = freshContract.custom_pricing || {};
      const applicantCount = latestPricing.applicant_count || 1;
      const isIsraeli = freshContract.client_country === 'IL';
      const currency = isIsraeli ? 'NIS' : 'USD';
      const pricingTiers = latestPricing.pricing_tiers || {};
      const getCurrentTierKey = (count: number) => {
        if (count === 1) return '1';
        if (count === 2) return '2';
        if (count === 3) return '3';
        if (count >= 4 && count <= 7) return '4-7';
        if (count >= 8 && count <= 9) return '8-9';
        if (count >= 10 && count <= 15) return '10-15';
        return '16+';
      };
      const currentTierKey = getCurrentTierKey(applicantCount);
      const currentPricePerApplicant = pricingTiers[currentTierKey] || 0;
      const total = currentPricePerApplicant * applicantCount;
      const discount = Number(latestPricing.discount_percentage) || 0;
      const discountAmount = Math.round(total * (discount / 100));
      const finalAmount = total - discountAmount;
      // Debug logging

      if (!applicantCount || applicantCount < 1) {
        alert('Please set the number of applicants before signing.');
        return;
      }
      // Recalculate payment plan amounts and convert "value + VAT" format to separate numeric values
      let updatedPaymentPlan = latestPricing.payment_plan || [];
      if (updatedPaymentPlan.length > 0) {
        const totalPercent = updatedPaymentPlan.reduce((sum: number, row: any) => sum + Number(row.percent), 0) || 1;
        updatedPaymentPlan = updatedPaymentPlan.map((row: any, idx: number) => {
          // Parse the "value + VAT" format to extract separate values
          let value = 0;
          let value_vat = 0;

          if (typeof row.value === 'string' && row.value.includes('+')) {
            // Extract numbers from "value + vat" format
            const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
            value = parts[0] || 0;
            value_vat = parts[1] || 0;
          } else {
            // If it's already a number or doesn't have the format, use as is
            value = parseFloat(row.value) || 0;
            value_vat = 0;
          }

          return {
            ...row,
            value: value,
            value_vat: value_vat,
            amount: value + value_vat, // Keep amount for backward compatibility
            payment_order: row.payment_order || row.due_date || (row.label || `Payment ${idx + 1}`),
            notes: row.notes || '',
            due_date: row.due_date || null,
            percent: row.percent || 0,
          };
        });
      }
      // Update the contract with the rebuilt payment plan and final amount before signing
      // Ensure payment plan has all required fields for contractAutomation
      const formattedPaymentPlan = updatedPaymentPlan.map((row: any, idx: number) => ({
        percent: row.percent || 0,
        due_date: row.due_date || null,
        value: row.value,
        value_vat: row.value_vat || 0,
        payment_order: row.payment_order || row.due_date || (row.label || `Payment ${idx + 1}`),
        notes: row.notes || '',
        label: row.label || row.payment_order || `Payment ${idx + 1}`,
      }));

      await supabase.from('contracts').update({
        custom_pricing: {
          ...latestPricing,
          pricing_tiers: pricingTiers,
          currency,
          total_amount: total,
          discount_amount: discountAmount,
          final_amount: finalAmount,
          payment_plan: formattedPaymentPlan,
        }
      }).eq('id', contract.id);

      // Fill TipTap JSON with clientInputs
      const unsignedContent = resolveContractBodyContent(contract, template);
      const filledContent = fillTiptapJsonWithInputs(
        unsignedContent,
        clientInputs,
        '',
        { text: 0, signature: 0 }
      );
      // Save filled content to DB before marking as signed
      await supabase.from('contracts').update({
        custom_content: filledContent,
        // Placeholder body kept for cloning an amended draft later; custom_content
        // no longer contains the placeholders once it is filled.
        pre_sign_content: (contract as any).pre_sign_content ?? unsignedContent,
      }).eq('id', contract.id);

      const { data: updatedContract, error } = await supabase
        .from('contracts')
        .update({
          status: 'signed',
          signed_at: new Date().toISOString()
        })
        .eq('id', contract.id)
        .select()
        .single();

      if (error) throw error;

      // Update the client's balance in the leads table to the contract's final_amount
      if (client && client.id && finalAmount) {
        const { error: balanceError } = await supabase
          .from('leads')
          .update({ balance: finalAmount })
          .eq('id', client.id);
        if (balanceError) {
          console.error('Failed to update client balance:', balanceError);
          alert('Contract signed, but failed to update client balance.');
        }
      }

      // NOTE: Do not auto-generate payment plans/proformas on sign.
      alert('Contract signed! Payment plan has been automatically generated.');
      window.location.assign(getLeadPagePath());

    } catch (error) {
      console.error('Error signing contract:', error);
      alert('Failed to sign contract. Please try again.');
    }
  };

  // Add handler for country change (deprecated - currency now comes from lead)
  const handleCountryChange = async (newCountry: string) => {
    if (!contract) return;
    // Update contract in DB
    await supabase.from('contracts').update({ client_country: newCountry }).eq('id', contract.id);
    // Update local contract state
    setContract((prev: any) => ({ ...prev, client_country: newCountry }));
    // Recalculate pricing tiers and currency - use lead's currency instead
    const currency = customPricing?.currency || '₪';
    const isIsraeli = currency === '₪' || currency === 'ILS' || currency === 'NIS';
    // Rebuild pricing tiers
    const pricingTiers: { [key: string]: number } = {};
    const tierStructure = [
      { key: '1', label: 'For one applicant', count: 1 },
      { key: '2', label: 'For 2 applicants', count: 2 },
      { key: '3', label: 'For 3 applicants', count: 3 },
      { key: '4-7', label: 'For 4-7 applicants', count: 4 },
      { key: '8-9', label: 'For 8-9 applicants', count: 8 },
      { key: '10-15', label: 'For 10-15 applicants', count: 10 },
      { key: '16+', label: 'For 16 applicants or more', count: 16 }
    ];
    tierStructure.forEach(tier => {
      const priceTier = getPricePerApplicant(tier.count, isIsraeli);
      const pricePerApplicant = isIsraeli && 'priceWithVat' in priceTier ? priceTier.priceWithVat : priceTier.price;
      pricingTiers[tier.key] = pricePerApplicant;
    });
    // Recalculate totals
    const applicantCount = customPricing?.applicant_count || 1;
    const currentTierKey = getCurrentTierKey(applicantCount);
    const currentPricePerApplicant = pricingTiers[currentTierKey];
    const total = currentPricePerApplicant * applicantCount;
    const discount = Number(customPricing?.discount_percentage) || 0;
    const discountAmount = Math.round(total * (discount / 100));
    const finalAmount = total - discountAmount;
    // Recalculate payment plan amounts
    let paymentPlan = customPricing?.payment_plan || [];
    if (paymentPlan.length > 0) {
      const totalPercent = paymentPlan.reduce((sum: number, row: any) => sum + Number(row.percent), 0) || 1;
      paymentPlan = paymentPlan.map((row: any) => ({
        ...row,
        value: Math.round(finalAmount * (Number(row.percent) / totalPercent)),
      }));
    }
    // Update customPricing
    const updatedPricing = {
      ...customPricing,
      pricing_tiers: pricingTiers,
      currency,
      total_amount: total,
      discount_amount: discountAmount,
      final_amount: finalAmount,
      payment_plan: paymentPlan,
    };
    setCustomPricing(updatedPricing);
    setRenderKey(prev => prev + 1); // Force re-render of editor content
    // Save to DB
    await supabase.from('contracts').update({
      custom_pricing: updatedPricing
    }).eq('id', contract.id);
    setContract((prev: any) => ({ ...prev, custom_pricing: updatedPricing }));
  };

  // Helper to render TipTap JSON as React elements, with support for dynamic fields in 'View as Client' mode
  // Helper function to detect RTL text (Hebrew, Arabic)
  const isRTL = (text: string): boolean => {
    if (!text) return false;
    const rtlChars = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
    return rtlChars.test(text);
  };

  const extractTextContent = (node: any): string => {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(extractTextContent).join(' ');
    if (node.type === 'text' && node.text) return node.text;
    if (node.content) return extractTextContent(node.content);
    return '';
  };

  /** Match PublicContractView: honor saved align, otherwise infer from Hebrew/Arabic text. */
  const getBlockDirection = (
    textContent: string,
    savedAlign?: string | null,
  ): { dir?: 'rtl' | 'ltr'; textAlign: React.CSSProperties['textAlign'] } => {
    const rtl = isRTL(textContent);
    // Editor uses dir="auto", so Hebrew often looked right-aligned even with textAlign left/null.
    // Prefer script detection so signed/read-only view matches what was seen while editing.
    if (savedAlign === 'right' || (rtl && (savedAlign === 'left' || !savedAlign))) {
      return { dir: 'rtl', textAlign: 'right' };
    }
    if (savedAlign === 'left') return { dir: 'ltr', textAlign: 'left' };
    if (savedAlign === 'center') return { textAlign: 'center' };
    if (savedAlign === 'justify') {
      return { dir: rtl ? 'rtl' : 'ltr', textAlign: 'justify' };
    }
    return { dir: rtl ? 'rtl' : 'ltr', textAlign: rtl ? 'right' : 'left' };
  };

  const renderTiptapContent = (
    content: any,
    keyPrefix = '',
    asClient = false,
    signaturePads?: { [key: string]: any },
    applicantPriceIndex?: { current: number },
    paymentPlanIndex?: { current: number },
    isReadOnly = false,
    placeholderIndex?: { text: number; signature: number }
  ): React.ReactNode => {
    if (!placeholderIndex) placeholderIndex = { text: 0, signature: 0 };
    if (!content) return null;
    if (Array.isArray(content)) {
      // Initialize indices if not provided
      if (!applicantPriceIndex) applicantPriceIndex = { current: 0 };
      if (!paymentPlanIndex) paymentPlanIndex = { current: 0 };
      // In renderTiptapContent, when recursing into an array, pass the SAME placeholderIndex object to all children (do NOT clone)
      return content.map((n, i) =>
        renderTiptapContent(
          n,
          keyPrefix + '-' + i,
          asClient,
          signaturePads,
          applicantPriceIndex,
          paymentPlanIndex,
          isReadOnly,
          placeholderIndex // DO NOT CLONE
        )
      );
    }
    if (content.type === 'text') {
      let text = content.text;

      // Check for date placeholders first - handle {{date:ID}} before other placeholders
      if (text && /\{\{date:([^}]+)\}\}/.test(text)) {
        const parts = [];
        let lastIndex = 0;
        const dateRegex = /\{\{date:([^}]+)\}\}/g;
        let dateMatch;

        while ((dateMatch = dateRegex.exec(text)) !== null) {
          if (dateMatch.index > lastIndex) {
            const normalText = text.slice(lastIndex, dateMatch.index);
            parts.push(normalText);
          }
          const id = dateMatch[1];
          const dateValue = clientInputs[id] || '';

          parts.push(
            <span
              key={id}
              className="inline-flex items-center relative field-wrapper"
              style={{
                verticalAlign: 'middle',
                margin: '0 8px',
                display: 'inline-flex',
                gap: '4px'
              }}
              data-field-id={id}
              data-field-type="date"
            >
              <input
                type="date"
                className="input input-bordered bg-white border-2 border-blue-300 focus:border-blue-500 rounded-lg"
                value={dateValue ? (() => {
                  // Ensure the value is in YYYY-MM-DD format for date inputs
                  if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
                    return dateValue;
                  }
                  try {
                    const date = new Date(dateValue);
                    if (!isNaN(date.getTime())) {
                      const year = date.getFullYear();
                      const month = String(date.getMonth() + 1).padStart(2, '0');
                      const day = String(date.getDate()).padStart(2, '0');
                      return `${year}-${month}-${day}`;
                    }
                  } catch (e) {
                  }
                  return '';
                })() : ''}
                onChange={e => {
                  const selectedDate = e.target.value;
                  setClientInputs(inputs => ({ ...inputs, [id]: selectedDate }));
                }}
                disabled={isReadOnly}
                required
                aria-label="Select date (required)"
                placeholder=""
                readOnly={false}
                autoComplete="off"
                data-input-type="date"
                style={{
                  minWidth: 200,
                  width: '100%',
                  padding: '10px 14px',
                  fontSize: '16px',
                  lineHeight: '1.5',
                  margin: 0,
                  color: '#111827',
                  WebkitTextFillColor: '#111827',
                  cursor: isReadOnly ? 'not-allowed' : 'pointer',
                  appearance: 'auto',
                  WebkitAppearance: 'menulist',
                  MozAppearance: 'menulist'
                }}
              />
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (editor) {
                      const content = editor.getJSON();
                      const removePlaceholder = (node: any): any => {
                        if (node.type === 'text' && node.text) {
                          const newText = node.text.replace(new RegExp(`\\{\\{date:${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g'), '');
                          if (newText !== node.text) {
                            return newText ? { ...node, text: newText } : null;
                          }
                        }
                        if (node.content) {
                          const processedContent = Array.isArray(node.content)
                            ? node.content.map(removePlaceholder).filter(Boolean)
                            : removePlaceholder(node.content);
                          return { ...node, content: processedContent };
                        }
                        return node;
                      };
                      const newContent = removePlaceholder(content);
                      editor.commands.setContent(newContent);
                    }
                    setClientInputs(inputs => {
                      const newInputs = { ...inputs };
                      delete newInputs[id];
                      return newInputs;
                    });
                  }}
                  className="btn btn-circle btn-xs btn-error"
                  style={{
                    width: '20px',
                    height: '20px',
                    minHeight: '20px',
                    padding: 0,
                    flexShrink: 0
                  }}
                  title="Delete field"
                >
                  <MinusIcon className="w-3 h-3" />
                </button>
              )}
            </span>
          );
          lastIndex = dateRegex.lastIndex;
        }
        if (lastIndex < text.length) {
          parts.push(text.slice(lastIndex));
        }

        // After handling date placeholders, process the rest of the text normally
        // But first, let's recursively process any remaining placeholders
        return parts.map((part, idx) => {
          if (typeof part === 'string' && (part.includes('{{text}}') || part.includes('{{signature}}') || part.includes('{{'))) {
            // If this part still has other placeholders, process it through the normal flow
            // We'll handle this by creating a temporary text node
            const tempContent = { type: 'text', text: part };
            return <React.Fragment key={keyPrefix + '-date-part-' + idx}>
              {renderTiptapContent(tempContent, keyPrefix + '-date-' + idx, asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex)}
            </React.Fragment>;
          }
          return part;
        });
      }

      // First, handle payment plan row placeholders - MUST be before text:ID processing to avoid early return
      if (text && text.includes('{{payment_plan_row}}') && customPricing && customPricing.payment_plan) {
        if (!paymentPlanIndex) paymentPlanIndex = { current: 0 };
        let result: (string | JSX.Element)[] = [];
        let lastIdx = 0;
        let match;
        const regex = /\{\{payment_plan_row\}\}/g;
        while ((match = regex.exec(text)) !== null) {
          if (match.index > lastIdx) {
            result.push(text.slice(lastIdx, match.index));
          }
          const rowIndex = paymentPlanIndex.current;
          const row = customPricing.payment_plan[rowIndex];
          paymentPlanIndex.current++;
          if (row) {
            // Handle the new value format "value + VAT" or just "value"
            let displayValue = '0';
            if (row.value) {
              if (typeof row.value === 'string' && row.value.includes('+')) {
                // Parse "value + VAT" format
                const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
                const totalValue = parts.reduce((sum: number, part: number) => sum + part, 0);
                displayValue = totalValue.toLocaleString();
              } else {
                // Handle numeric value or simple string
                const numValue = parseFloat(row.value) || 0;
                displayValue = numValue.toLocaleString();
              }
            }

            // Use the exact same value format as shown in the payment plan panel
            let displayValueStr = '0';
            if (row.value) {
              if (typeof row.value === 'string' && row.value.includes('+')) {
                // Keep the "value + VAT" format exactly as it appears in the panel
                displayValueStr = row.value;
              } else {
                // Handle numeric value or simple string
                const numValue = parseFloat(row.value) || 0;
                displayValueStr = numValue.toString();
              }
            }

            result.push(
              <span className="inline-block text-black font-medium border-b-2 border-black" key={keyPrefix + '-pprow-' + rowIndex}>
                {row.percent}% = {customPricing.currency} {displayValueStr}
              </span>
            );
          } else {
            result.push('');
          }
          lastIdx = match.index + match[0].length;
        }
        if (lastIdx < text.length) {
          result.push(text.slice(lastIdx));
        }
        // Recursively process any remaining placeholders in the result
        if (result.length > 0) {
          const processedResult = result.map((part, idx) => {
            if (typeof part === 'string' && (part.includes('{{text') || part.includes('{{date') || part.includes('{{signature'))) {
              // Process remaining placeholders in this text part
              const tempContent = { type: 'text', text: part };
              return renderTiptapContent(tempContent, keyPrefix + '-pprow-' + idx, asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex);
            }
            return part;
          });
          // Flatten the result in case recursive calls return arrays
          return processedResult.flat().filter(item => item !== null && item !== undefined);
        }
      }

      // Now handle {{text:ID}}, {{date:ID}}, and {{signature:ID}} placeholders (with IDs)
      // Check specifically for placeholders WITH IDs (the :ID part is required)
      if (text && /\{\{(text|date|signature):[^}]+\}\}/.test(text)) {
        const parts = [];
        let lastIndex = 0;
        // Match ONLY placeholders with IDs (require the :ID part)
        const regex = /({{text:[^}]+}}|{{date:[^}]+}}|{{signature:[^}]+}}|\n)/g;
        let match;

        while ((match = regex.exec(text)) !== null) {
          if (match.index > lastIndex) {
            const normalText = text.slice(lastIndex, match.index);
            parts.push(normalText);
          }
          const placeholder = match[1];

          // Parse the placeholder - all these have IDs
          const textMatch = placeholder.match(/^{{text:([^}]+)}}$/);
          const dateMatch = placeholder.match(/^{{date:([^}]+)}}$/);
          const sigMatch = placeholder.match(/^{{signature:([^}]+)}}$/);

          // Handle date fields first
          if (dateMatch) {
            const baseId = dateMatch[1];
            const dateValue = clientInputs[baseId] || '';

            const fieldPosition = fieldPositions[baseId] || { x: 0, y: 0 };
            parts.push(
              <span
                key={baseId}
                draggable={!isReadOnly && editing}
                onDragStart={(e) => {
                  if (!isReadOnly && editing) {
                    setDraggingFieldId(baseId);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', baseId);
                    const rect = e.currentTarget.getBoundingClientRect();
                    e.dataTransfer.setData('application/x-offset', `${e.clientX - rect.left},${e.clientY - rect.top}`);
                    e.currentTarget.style.opacity = '0.5';
                  }
                }}
                onDrag={(e) => {
                  if (!isReadOnly && editing && draggingFieldId === baseId && e.clientX > 0 && e.clientY > 0) {
                    const offset = e.dataTransfer.getData('application/x-offset');
                    if (offset) {
                      const [offsetX, offsetY] = offset.split(',').map(Number);
                      const newX = e.clientX - offsetX;
                      const newY = e.clientY - offsetY;
                      setFieldPositions(prev => ({
                        ...prev,
                        [baseId]: { x: newX, y: newY }
                      }));
                    }
                  }
                }}
                onDragEnd={(e) => {
                  setDraggingFieldId(null);
                  e.currentTarget.style.opacity = '1';
                }}
                onDragOver={(e) => {
                  if (!isReadOnly && editing) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }
                }}
                onDrop={(e) => {
                  if (!isReadOnly && editing) {
                    e.preventDefault();
                    const draggedId = e.dataTransfer.getData('text/plain');
                    if (draggedId && draggedId !== baseId) {
                      // Swap positions
                      const draggedPos = fieldPositions[draggedId] || { x: 0, y: 0 };
                      const currentPos = fieldPositions[baseId] || { x: 0, y: 0 };
                      setFieldPositions(prev => ({
                        ...prev,
                        [draggedId]: currentPos,
                        [baseId]: draggedPos
                      }));
                    }
                  }
                }}
                className="inline-flex items-center relative field-wrapper"
                style={{
                  verticalAlign: 'middle',
                  margin: '0 8px',
                  display: 'inline-flex',
                  gap: '4px',
                  position: editing && !isReadOnly ? 'absolute' : 'relative',
                  left: editing && !isReadOnly && fieldPosition.x ? `${fieldPosition.x}px` : 'auto',
                  top: editing && !isReadOnly && fieldPosition.y ? `${fieldPosition.y}px` : 'auto',
                  cursor: editing && !isReadOnly ? 'move' : 'default',
                  zIndex: editing && !isReadOnly ? 1000 : 'auto'
                }}
                data-field-id={baseId}
                data-field-type="date"
              >
                <input
                  type="date"
                  className="input input-bordered bg-white border-2 border-blue-300 focus:border-blue-500 rounded-lg"
                  value={dateValue ? (() => {
                    if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
                      return dateValue;
                    }
                    try {
                      const date = new Date(dateValue);
                      if (!isNaN(date.getTime())) {
                        const year = date.getFullYear();
                        const month = String(date.getMonth() + 1).padStart(2, '0');
                        const day = String(date.getDate()).padStart(2, '0');
                        return `${year}-${month}-${day}`;
                      }
                    } catch (e) {
                    }
                    return '';
                  })() : ''}
                  onChange={e => {
                    const selectedDate = e.target.value;
                    setClientInputs(inputs => ({ ...inputs, [baseId]: selectedDate }));
                  }}
                  disabled={isReadOnly}
                  required
                  aria-label="Select date (required)"
                  placeholder=""
                  readOnly={false}
                  autoComplete="off"
                  data-input-type="date"
                  style={{
                    minWidth: 200,
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '16px',
                    lineHeight: '1.5',
                    margin: 0,
                    color: '#111827',
                    WebkitTextFillColor: '#111827',
                    cursor: isReadOnly ? 'not-allowed' : 'pointer',
                    appearance: 'auto',
                    WebkitAppearance: 'menulist',
                    MozAppearance: 'menulist'
                  }}
                />
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (editor) {
                        const content = editor.getJSON();
                        const removePlaceholder = (node: any): any => {
                          if (node.type === 'text' && node.text) {
                            const newText = node.text.replace(new RegExp(`\\{\\{date:${baseId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g'), '');
                            if (newText !== node.text) {
                              return newText ? { ...node, text: newText } : null;
                            }
                          }
                          if (node.content) {
                            const processedContent = Array.isArray(node.content)
                              ? node.content.map(removePlaceholder).filter(Boolean)
                              : removePlaceholder(node.content);
                            return { ...node, content: processedContent };
                          }
                          return node;
                        };
                        const newContent = removePlaceholder(content);
                        editor.commands.setContent(newContent);
                      }
                      setClientInputs(inputs => {
                        const newInputs = { ...inputs };
                        delete newInputs[baseId];
                        return newInputs;
                      });
                    }}
                    className="btn btn-circle btn-xs btn-error"
                    style={{
                      width: '20px',
                      height: '20px',
                      minHeight: '20px',
                      padding: 0,
                      flexShrink: 0
                    }}
                    title="Delete field"
                  >
                    <MinusIcon className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
            lastIndex = match.index + match[1].length;
            continue;
          }

          // Handle text fields with IDs
          if (textMatch) {
            // Extract base ID from placeholder (e.g., "applicant" from "{{text:applicant}}")
            const baseId = textMatch[1];
            const baseIdLower = baseId.toLowerCase();

            // Check if this is an applicant field
            const isApplicantField = baseIdLower.startsWith('text:applicant') ||
              baseIdLower.startsWith('applicant') ||
              baseIdLower.includes('applicant');

            // For applicant fields, create unique instance ID to prevent state sharing
            // Use match.index + keyPrefix for stable, unique IDs across renders
            let id: string;
            if (isApplicantField) {
              const uniqueKey = `${keyPrefix}-${match.index}`.replace(/[^a-zA-Z0-9-]/g, '-');
              id = `${baseId}-${uniqueKey}`;
            } else {
              id = baseId;
            }

            const textFieldPosition = fieldPositions[id] || { x: 0, y: 0 };

            parts.push(
              <span
                key={id}
                draggable={!isReadOnly && editing}
                onDragStart={(e) => {
                  if (!isReadOnly && editing) {
                    setDraggingFieldId(id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', id);
                    const rect = e.currentTarget.getBoundingClientRect();
                    e.dataTransfer.setData('application/x-offset', `${e.clientX - rect.left},${e.clientY - rect.top}`);
                    e.currentTarget.style.opacity = '0.5';
                  }
                }}
                onDrag={(e) => {
                  if (!isReadOnly && editing && draggingFieldId === id && e.clientX > 0 && e.clientY > 0) {
                    const offset = e.dataTransfer.getData('application/x-offset');
                    if (offset) {
                      const [offsetX, offsetY] = offset.split(',').map(Number);
                      const newX = e.clientX - offsetX;
                      const newY = e.clientY - offsetY;
                      setFieldPositions(prev => ({
                        ...prev,
                        [id]: { x: newX, y: newY }
                      }));
                    }
                  }
                }}
                onDragEnd={(e) => {
                  setDraggingFieldId(null);
                  e.currentTarget.style.opacity = '1';
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  margin: '0 8px',
                  verticalAlign: 'middle',
                  position: editing && !isReadOnly ? 'absolute' : 'relative',
                  left: editing && !isReadOnly && textFieldPosition.x ? `${textFieldPosition.x}px` : 'auto',
                  top: editing && !isReadOnly && textFieldPosition.y ? `${textFieldPosition.y}px` : 'auto',
                  gap: '4px',
                  cursor: editing && !isReadOnly ? 'move' : 'default',
                  zIndex: editing && !isReadOnly ? 1000 : 'auto'
                }}
              >
                <input
                  className="input input-bordered bg-white border-2 border-blue-300 focus:border-blue-500 rounded-lg"
                  placeholder={isApplicantField ? 'Enter applicant name' : 'Enter text'}
                  style={{
                    minWidth: 200,
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '16px',
                    lineHeight: '1.5',
                    margin: 0
                  }}
                  value={clientInputs[id] || ''}
                  onChange={e => setClientInputs(inputs => ({ ...inputs, [id]: e.target.value }))}
                  disabled={isReadOnly}
                />
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      // Remove the placeholder from the editor content
                      if (editor) {
                        const content = editor.getJSON();
                        const removePlaceholder = (node: any): any => {
                          if (node.type === 'text' && node.text) {
                            const newText = node.text.replace(new RegExp(`\\{\\{text:${baseId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g'), '');
                            if (newText !== node.text) {
                              return newText ? { ...node, text: newText } : null;
                            }
                          }
                          if (node.content) {
                            const processedContent = Array.isArray(node.content)
                              ? node.content.map(removePlaceholder).filter(Boolean)
                              : removePlaceholder(node.content);
                            return { ...node, content: processedContent };
                          }
                          return node;
                        };
                        const newContent = removePlaceholder(content);
                        editor.commands.setContent(newContent);
                      }
                      // Remove from clientInputs
                      setClientInputs(inputs => {
                        const newInputs = { ...inputs };
                        delete newInputs[id];
                        return newInputs;
                      });
                    }}
                    className="btn btn-circle btn-xs btn-error"
                    style={{
                      width: '20px',
                      height: '20px',
                      minHeight: '20px',
                      padding: 0,
                      flexShrink: 0
                    }}
                    title="Delete field"
                  >
                    <MinusIcon className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
            lastIndex = match.index + match[1].length;
            continue;
          }

          // Handle signature fields with IDs
          if (sigMatch) {
            const baseId = sigMatch[1];
            const signatureData = clientInputs[baseId];

            if (signatureData && signatureData.startsWith('data:image/')) {
              parts.push(
                <span key={baseId} className="inline-flex items-center gap-4 mx-2">
                  <span className="inline-block">
                    <img
                      src={signatureData}
                      alt="Signature"
                      style={{ width: 200, height: 80, display: 'block', borderRadius: 8, border: '1px solid #ccc' }}
                    />
                  </span>
                  {/* Stamp image */}
                  <div className="flex-shrink-0">
                    <img
                      src="/חתימה מסמכים (5).png"
                      alt="Stamp"
                      className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                    />
                  </div>
                </span>
              );
            } else {
              parts.push(
                <span
                  key={baseId}
                  className="inline-flex items-center gap-4 mx-2 align-middle relative"
                  style={{
                    minWidth: 220,
                    minHeight: 100
                  }}
                >
                  <div className="border-2 border-blue-300 rounded-lg bg-gray-50 p-3">
                    <SignaturePad
                      ref={ref => {
                        if (ref && signaturePads) signaturePads[baseId] = ref;
                        // Disable signature pad in edit mode or when read-only
                        if (ref && (isReadOnly || editing)) {
                          ref.getCanvas().style.pointerEvents = 'none';
                          ref.getCanvas().style.opacity = '0.6';
                        }
                      }}
                      penColor="#4c6fff"
                      backgroundColor="transparent"
                      canvasProps={{
                        width: 200,
                        height: 80,
                        style: {
                          display: 'block',
                          borderRadius: 8,
                          background: 'transparent',
                          // Inactive in edit mode or when read-only
                          pointerEvents: (isReadOnly || editing) ? 'none' : 'auto',
                          opacity: (isReadOnly || editing) ? 0.6 : 1,
                        },
                      }}
                      onEnd={() => {
                        // Only allow signing when not in edit mode and not read-only
                        if (!isReadOnly && !editing && signaturePads && signaturePads[baseId]) {
                          const dataUrl = signaturePads[baseId].getTrimmedCanvas().toDataURL('image/png');
                          setClientInputs(inputs => ({ ...inputs, [baseId]: dataUrl }));
                        }
                      }}
                    />
                    <div className="text-xs text-gray-500 text-center mt-2 font-medium">Sign here</div>
                  </div>
                  {/* Stamp image */}
                  <div className="flex-shrink-0">
                    <img
                      src="/חתימה מסמכים (5).png"
                      alt="Stamp"
                      className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                    />
                  </div>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (editor) {
                          const content = editor.getJSON();
                          const removePlaceholder = (node: any): any => {
                            if (node.type === 'text' && node.text) {
                              const newText = node.text.replace(new RegExp(`\\{\\{signature:${baseId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g'), '');
                              if (newText !== node.text) {
                                return newText ? { ...node, text: newText } : null;
                              }
                            }
                            if (node.content) {
                              const processedContent = Array.isArray(node.content)
                                ? node.content.map(removePlaceholder).filter(Boolean)
                                : removePlaceholder(node.content);
                              return { ...node, content: processedContent };
                            }
                            return node;
                          };
                          const newContent = removePlaceholder(content);
                          editor.commands.setContent(newContent);
                        }
                        setClientInputs(inputs => {
                          const newInputs = { ...inputs };
                          delete newInputs[baseId];
                          return newInputs;
                        });
                      }}
                      className="btn btn-circle btn-xs btn-error"
                      style={{
                        position: 'absolute',
                        top: '-8px',
                        right: '-8px',
                        width: '20px',
                        height: '20px',
                        minHeight: '20px',
                        padding: 0,
                        zIndex: 10
                      }}
                      title="Delete field"
                    >
                      <MinusIcon className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            }
            lastIndex = match.index + match[1].length;
            continue;
          }

          // Handle newline
          if (placeholder === '\n') {
            parts.push(<br key={keyPrefix + '-br-' + match.index} />);
          }
          lastIndex = match.index + match[1].length;
        }

        if (lastIndex < text.length) {
          parts.push(text.slice(lastIndex));
        }

        // If we processed placeholders with IDs, return the parts
        // Otherwise, continue to process {{text}} and {{signature}} without IDs below
        if (parts.length > 0) {
          return parts;
        }
      }

      // Always render {{text}}, {{date}}, and {{signature}} as input fields and signature pads (placeholders without IDs)
      if (text && /\{\{(text|date|signature)\}\}/.test(text)) {
        const parts = [];
        let lastIndex = 0;
        const regex = /({{text}}|{{date}}|{{signature}}|\n)/g;
        let match;
        let textCounter = 1;
        let dateCounter = 1;
        let signatureCounter = 1;

        while ((match = regex.exec(text)) !== null) {
          if (match.index > lastIndex) {
            const normalText = text.slice(lastIndex, match.index);
            parts.push(normalText);
          }
          const placeholder = match[1];

          if (placeholder === '{{text}}') {
            const id = `text-${textCounter++}`;
            parts.push(
              <span
                key={id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  margin: '0 8px',
                  verticalAlign: 'middle',
                  position: 'relative',
                  gap: '4px'
                }}
              >
                <input
                  className="input input-bordered bg-white border-2 border-blue-300 focus:border-blue-500 rounded-lg"
                  placeholder="Enter text"
                  style={{
                    minWidth: 200,
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '16px',
                    lineHeight: '1.5',
                    margin: 0
                  }}
                  value={clientInputs[id] || ''}
                  onChange={e => setClientInputs(inputs => ({ ...inputs, [id]: e.target.value }))}
                  disabled={isReadOnly}
                />
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (editor) {
                        const content = editor.getJSON();
                        const removePlaceholder = (node: any): any => {
                          if (node.type === 'text' && node.text) {
                            const newText = node.text.replace(/\{\{text\}\}/, '');
                            if (newText !== node.text) {
                              return newText ? { ...node, text: newText } : null;
                            }
                          }
                          if (node.content) {
                            const processedContent = Array.isArray(node.content)
                              ? node.content.map(removePlaceholder).filter(Boolean)
                              : removePlaceholder(node.content);
                            return { ...node, content: processedContent };
                          }
                          return node;
                        };
                        const newContent = removePlaceholder(content);
                        editor.commands.setContent(newContent);
                      }
                      setClientInputs(inputs => {
                        const newInputs = { ...inputs };
                        delete newInputs[id];
                        return newInputs;
                      });
                    }}
                    className="btn btn-circle btn-xs btn-error"
                    style={{
                      width: '20px',
                      height: '20px',
                      minHeight: '20px',
                      padding: 0,
                      flexShrink: 0
                    }}
                    title="Delete field"
                  >
                    <MinusIcon className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
          } else if (placeholder === '{{date}}') {
            const id = `date-${dateCounter++}`;
            const dateValue = clientInputs[id] || '';
            parts.push(
              <span
                key={id}
                className="inline-flex items-center relative field-wrapper"
                style={{
                  verticalAlign: 'middle',
                  margin: '0 8px',
                  display: 'inline-flex',
                  gap: '4px'
                }}
                data-field-id={id}
                data-field-type="date"
              >
                <input
                  type="date"
                  className="input input-bordered bg-white border-2 border-blue-300 focus:border-blue-500 rounded-lg"
                  value={dateValue ? (() => {
                    if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
                      return dateValue;
                    }
                    try {
                      const date = new Date(dateValue);
                      if (!isNaN(date.getTime())) {
                        const year = date.getFullYear();
                        const month = String(date.getMonth() + 1).padStart(2, '0');
                        const day = String(date.getDate()).padStart(2, '0');
                        return `${year}-${month}-${day}`;
                      }
                    } catch (e) {
                    }
                    return '';
                  })() : ''}
                  onChange={e => {
                    const selectedDate = e.target.value;
                    setClientInputs(inputs => ({ ...inputs, [id]: selectedDate }));
                  }}
                  disabled={isReadOnly}
                  required
                  aria-label="Select date (required)"
                  placeholder=""
                  readOnly={false}
                  autoComplete="off"
                  data-input-type="date"
                  style={{
                    minWidth: 200,
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '16px',
                    lineHeight: '1.5',
                    margin: 0,
                    color: '#111827',
                    WebkitTextFillColor: '#111827',
                    cursor: isReadOnly ? 'not-allowed' : 'pointer',
                    appearance: 'auto',
                    WebkitAppearance: 'menulist',
                    MozAppearance: 'menulist'
                  }}
                />
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (editor) {
                        const content = editor.getJSON();
                        const removePlaceholder = (node: any): any => {
                          if (node.type === 'text' && node.text) {
                            const newText = node.text.replace(/\{\{date\}\}/, '');
                            if (newText !== node.text) {
                              return newText ? { ...node, text: newText } : null;
                            }
                          }
                          if (node.content) {
                            const processedContent = Array.isArray(node.content)
                              ? node.content.map(removePlaceholder).filter(Boolean)
                              : removePlaceholder(node.content);
                            return { ...node, content: processedContent };
                          }
                          return node;
                        };
                        const newContent = removePlaceholder(content);
                        editor.commands.setContent(newContent);
                      }
                      setClientInputs(inputs => {
                        const newInputs = { ...inputs };
                        delete newInputs[id];
                        return newInputs;
                      });
                    }}
                    className="btn btn-circle btn-xs btn-error"
                    style={{
                      width: '20px',
                      height: '20px',
                      minHeight: '20px',
                      padding: 0,
                      flexShrink: 0
                    }}
                    title="Delete field"
                  >
                    <MinusIcon className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
          } else if (placeholder === '{{signature}}') {
            const id = `signature-${signatureCounter++}`;
            const signatureData = clientInputs[id];

            if (signatureData && signatureData.startsWith('data:image/')) {
              parts.push(
                <span key={id} className="inline-flex items-center gap-4 mx-2">
                  <span className="inline-block">
                    <img
                      src={signatureData}
                      alt="Signature"
                      style={{ width: 200, height: 80, display: 'block', borderRadius: 8, border: '1px solid #ccc' }}
                    />
                  </span>
                  {/* Stamp image */}
                  <div className="flex-shrink-0">
                    <img
                      src="/חתימה מסמכים (5).png"
                      alt="Stamp"
                      className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                    />
                  </div>
                </span>
              );
            } else {
              parts.push(
                <span key={id} className="inline-flex items-center gap-4 mx-2 align-middle relative" style={{ minWidth: 220, minHeight: 100 }}>
                  <div className="border-2 border-blue-300 rounded-lg bg-gray-50 p-3">
                    <SignaturePad
                      ref={ref => {
                        if (ref && signaturePads) signaturePads[id] = ref;
                        if (ref && isReadOnly) {
                          // Disable the canvas when read-only
                          ref.getCanvas().style.pointerEvents = 'none';
                          ref.getCanvas().style.opacity = '0.6';
                        }
                      }}
                      penColor="#4c6fff"
                      backgroundColor="transparent"
                      canvasProps={{
                        width: 200,
                        height: 80,
                        style: {
                          display: 'block',
                          borderRadius: 8,
                          background: 'transparent',
                          pointerEvents: isReadOnly ? 'none' : 'auto',
                          opacity: isReadOnly ? 0.6 : 1,
                        },
                      }}
                      onEnd={() => {
                        if (!isReadOnly && signaturePads && signaturePads[id]) {
                          const dataUrl = signaturePads[id].getTrimmedCanvas().toDataURL('image/png');
                          setClientInputs(inputs => ({ ...inputs, [id]: dataUrl }));
                        }
                      }}
                    />
                    <div className="text-xs text-gray-500 text-center mt-2 font-medium">Sign here</div>
                  </div>
                  {/* Stamp image */}
                  <div className="flex-shrink-0">
                    <img
                      src="/חתימה מסמכים (5).png"
                      alt="Stamp"
                      className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                    />
                  </div>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (editor) {
                          const content = editor.getJSON();
                          const removePlaceholder = (node: any): any => {
                            if (node.type === 'text' && node.text) {
                              const newText = node.text.replace(/\{\{signature\}\}/, '');
                              if (newText !== node.text) {
                                return newText ? { ...node, text: newText } : null;
                              }
                            }
                            if (node.content) {
                              const processedContent = Array.isArray(node.content)
                                ? node.content.map(removePlaceholder).filter(Boolean)
                                : removePlaceholder(node.content);
                              return { ...node, content: processedContent };
                            }
                            return node;
                          };
                          const newContent = removePlaceholder(content);
                          editor.commands.setContent(newContent);
                        }
                        setClientInputs(inputs => {
                          const newInputs = { ...inputs };
                          delete newInputs[id];
                          return newInputs;
                        });
                      }}
                      className="btn btn-circle btn-xs btn-error"
                      style={{
                        position: 'absolute',
                        top: '-8px',
                        right: '-8px',
                        width: '20px',
                        height: '20px',
                        minHeight: '20px',
                        padding: 0,
                        zIndex: 10
                      }}
                      title="Delete field"
                    >
                      <MinusIcon className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            }
          } else if (placeholder === '\n') {
            parts.push(<br key={keyPrefix + '-br-' + match.index} />);
          }
          lastIndex = match.index + match[1].length;
        }
        if (lastIndex < text.length) {
          parts.push(text.slice(lastIndex));
        }
        return parts;

      }

      // Replace other placeholders (but preserve text/signature placeholders in client view)
      text = fillAllPlaceholders(text, customPricing, client, contract);

      // Robustly replace price_per_applicant for each tier row
      if (text && customPricing && customPricing.pricing_tiers && text.includes('{{price_per_applicant}}')) {
        const currency = customPricing.currency || 'USD';

        // Get all available tiers in order
        const tierOrder = ['1', '2', '3', '4-7', '8-9', '10-15', '16+'];
        const availableTiers = tierOrder.filter(key =>
          customPricing.pricing_tiers[key] !== undefined &&
          customPricing.pricing_tiers[key] !== null &&
          customPricing.pricing_tiers[key] !== 0
        );

        let currentTierIndex = 0;

        // Find each {{price_per_applicant}} placeholder and replace it based on context
        while (text.includes('{{price_per_applicant}}')) {
          const placeholderIndex = text.indexOf('{{price_per_applicant}}');
          const contextBefore = text.substring(Math.max(0, placeholderIndex - 200), placeholderIndex);

          let tierKey: string | null = null;

          // Check for tier patterns in order of specificity (most specific first)
          // Support both English and Hebrew patterns
          const recentContext = contextBefore.substring(Math.max(0, contextBefore.length - 80));

          // 16+ patterns (English and Hebrew)
          if (/16\s*\+\s*applicant|16\s+or\s+more\s+applicant|16\s+applicant.*or\s+more/i.test(recentContext) ||
            /16\+?\s*מבקש|מעל\s*16|מ-?16\s*ומעלה/i.test(recentContext)) {
            tierKey = '16+';
          }
          // 10-15 patterns
          else if (/10\s*[-–]\s*15\s+applicant/i.test(recentContext) ||
            /10\s*[-–]\s*15\s*מבקש/i.test(recentContext)) {
            tierKey = '10-15';
          }
          // 8-9 patterns
          else if (/8\s*[-–]\s*9\s+applicant/i.test(recentContext) ||
            /8\s*[-–]\s*9\s*מבקש/i.test(recentContext)) {
            tierKey = '8-9';
          }
          // 4-7 patterns
          else if (/4\s*[-–]\s*7\s+applicant/i.test(recentContext) ||
            /4\s*[-–]\s*7\s*מבקש/i.test(recentContext)) {
            tierKey = '4-7';
          }
          // 3 applicants
          else if (/\b3\s+applicant/i.test(recentContext) ||
            /\b3\s*מבקש/i.test(recentContext)) {
            tierKey = '3';
          }
          // 2 applicants
          else if (/\b2\s+applicant/i.test(recentContext) ||
            /\b2\s*מבקש|שני\s*מבקש/i.test(recentContext)) {
            tierKey = '2';
          }
          // 1 applicant - including "לכל מבקש" (for each applicant)
          else if (/\b1\s+applicant|one\s+applicant|For\s+one\s+applicant/i.test(recentContext) ||
            /\b1\s*מבקש|מבקש\s*אחד|לכל\s*מבקש/i.test(recentContext)) {
            tierKey = '1';
          }

          // If no specific tier matched, use sequential replacement from available tiers
          if (!tierKey && currentTierIndex < availableTiers.length) {
            tierKey = availableTiers[currentTierIndex];
            console.log(`📝 renderTiptapContent: Using sequential tier ${tierKey} (index ${currentTierIndex} of ${availableTiers.length})`);
            currentTierIndex++;
          }

          if (tierKey && customPricing.pricing_tiers[tierKey] !== undefined) {
            const price = (customPricing.pricing_tiers[tierKey] || 0).toLocaleString();
            text = text.replace('{{price_per_applicant}}', `${currency} ${price}`);
            console.log(`✅ renderTiptapContent: Replaced {{price_per_applicant}} for tier ${tierKey} with ${currency} ${price}`);
          } else {
            console.warn('⚠️ renderTiptapContent: Could not determine tier. Recent context:', recentContext);
            text = text.replace('{{price_per_applicant}}', `${currency} 0`);
          }
        }
      }

      // Payment plan row placeholders are now handled at the top (line 2090)
      // This duplicate handler is removed to avoid conflicts with early returns

      // Handle individual pricing tier placeholders
      if (text && customPricing && customPricing.pricing_tiers) {
        const currency = customPricing.currency || 'USD';

        // Replace specific tier placeholders
        text = text.replace(/For one applicant-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For one applicant- ${currency} ${(customPricing.pricing_tiers['1'] || 0).toLocaleString()}`);

        text = text.replace(/For 2 applicants-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For 2 applicants- ${currency} ${(customPricing.pricing_tiers['2'] || 0).toLocaleString()}`);

        text = text.replace(/For 3 applicants-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For 3 applicants- ${currency} ${(customPricing.pricing_tiers['3'] || 0).toLocaleString()}`);

        text = text.replace(/For 4-7 applicants-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For 4-7 applicants- ${currency} ${(customPricing.pricing_tiers['4-7'] || 0).toLocaleString()}`);

        text = text.replace(/For 8-9 applicants-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For 8-9 applicants- ${currency} ${(customPricing.pricing_tiers['8-9'] || 0).toLocaleString()}`);

        text = text.replace(/For 10-15 applicants-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For 10-15 applicants- ${currency} ${(customPricing.pricing_tiers['10-15'] || 0).toLocaleString()}`);

        text = text.replace(/For 16 applicants or more-\s*[A-Z]{2,3}\s*[\d,]+/g,
          `For 16 applicants or more- ${currency} ${(customPricing.pricing_tiers['16+'] || 0).toLocaleString()}`);
      }

      // Handle payment plan placeholders
      if (text && text.includes('{{payment_plan_row}}') && customPricing && customPricing.payment_plan) {
        if (!paymentPlanIndex) paymentPlanIndex = { current: 0 };
        const rowIndex = paymentPlanIndex.current;
        const row = customPricing.payment_plan[rowIndex];
        paymentPlanIndex.current++;

        if (row) {
          if (asClient) {
            // In client view, show the payment plan data as text
            return (
              <span className="inline-block text-black font-medium border-b-2 border-black">
                {row.percent}% {row.due} = {customPricing.currency} {row.amount?.toLocaleString()}
              </span>
            );
          } else {
            // In admin view, show editable fields
            return (
              <span className="inline-flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg p-2 my-1">
                <input
                  type="number"
                  min={0}
                  max={100}
                  className="input input-bordered input-sm w-16 text-center bg-white"
                  value={row.percent}
                  onChange={e => handlePaymentPlanChange(rowIndex, 'percent', Number(e.target.value))}
                  placeholder="%"
                />
                <span className="text-sm font-medium">%</span>
                <input
                  type="text"
                  className="input input-bordered input-sm w-32 text-center bg-white"
                  value={row.due_date}
                  onChange={e => handlePaymentPlanChange(rowIndex, 'due_date', e.target.value)}
                  placeholder="When due"
                />
                <span className="text-sm font-medium">=</span>
                <input
                  type="number"
                  min={0}
                  className="input input-bordered input-sm w-24 text-center bg-white"
                  value={row.value}
                  onChange={e => handlePaymentPlanChange(rowIndex, 'value', Number(e.target.value))}
                  placeholder="Amount"
                />
                <span className="text-sm font-medium">{customPricing.currency}</span>
              </span>
            );
          }
        }
      }

      // Default placeholder replacement
      if (text && customPricing) {
        text = text.replace(/{{applicant_count}}/g, customPricing.applicant_count?.toString() || '');
        text = text.replace(/{{total_amount}}/g, customPricing.total_amount?.toLocaleString() || '');
        text = text.replace(/{{final_amount}}/g, customPricing.final_amount?.toLocaleString() || '');
        text = text.replace(/{{discount_percentage}}/g, customPricing.discount_percentage?.toString() || '');
        text = text.replace(/{{discount_amount}}/g, customPricing.discount_amount?.toLocaleString() || '');
        text = text.replace(/{{currency}}/g, customPricing.currency || '');
        text = text.replace(/{{client_name}}/g, client?.name || '');
        text = text.replace(/{{client_phone}}/g, client?.phone || client?.mobile || '');
        text = text.replace(/{{client_email}}/g, client?.email || '');
        // Don't replace {{date}} - it should be handled as a placeholder or date picker
        // Only replace generic {{date}} if we're sure it's not meant to be a date picker
        // text = text.replace(/{{date}}/g, new Date().toLocaleDateString());
      }

      // Apply text formatting
      if (content.marks && content.marks.length > 0) {
        const formattedText = content.marks.reduce((acc: any, mark: any) => {
          if (mark.type === 'bold') return <b key={keyPrefix}>{acc}</b>;
          if (mark.type === 'italic') return <i key={keyPrefix}>{acc}</i>;
          if (mark.type === 'underline') return <u key={keyPrefix}>{acc}</u>;
          if (mark.type === 'strike') return <s key={keyPrefix}>{acc}</s>;
          return acc;
        }, text);

        // Handle line breaks after formatting, including bold/italic runs.
        if (typeof text === 'string' && text.includes('\n')) {
          const lines = text.split('\n');
          const broken = lines.map((line: string, index: number) => (
            <React.Fragment key={keyPrefix + '-line-' + index}>
              {index > 0 && <br />}
              {line}
            </React.Fragment>
          ));
          return content.marks && content.marks.length > 0
            ? content.marks.reduce((acc: any, mark: any) => {
                if (mark.type === 'bold') return <b key={keyPrefix}>{acc}</b>;
                if (mark.type === 'italic') return <i key={keyPrefix}>{acc}</i>;
                if (mark.type === 'underline') return <u key={keyPrefix}>{acc}</u>;
                if (mark.type === 'strike') return <s key={keyPrefix}>{acc}</s>;
                return acc;
              }, broken)
            : broken;
        }
        return formattedText;
      }

      // Handle line breaks in plain text
      if (text && text.includes('\n')) {
        const lines = text.split('\n');
        return lines.map((line: string, index: number) => (
          <React.Fragment key={keyPrefix + '-line-' + index}>
            {index > 0 && <br />}
            {line}
          </React.Fragment>
        ));
      }
      return text;
    }

    switch (content.type) {
      case 'paragraph':
        const paragraphContent = renderTiptapContent(content.content, keyPrefix + '-p', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex);
        // Always render paragraphs - even empty ones represent line breaks
        const paragraphText = extractTextContent(content.content);
        const savedTextAlign = content.attrs?.textAlign as string | undefined;
        const { dir: paragraphDir, textAlign: paragraphAlign } = getBlockDirection(
          paragraphText,
          savedTextAlign,
        );
        const hasContent = Array.isArray(paragraphContent)
          ? paragraphContent.some((node) => node != null && node !== false && node !== '')
          : Boolean(paragraphContent && (typeof paragraphContent === 'string' ? paragraphContent.length > 0 : true));

        return (
          <p
            key={keyPrefix}
            className="mb-3"
            dir={paragraphDir || 'auto'}
            style={{ textAlign: paragraphAlign }}
          >
            {hasContent ? paragraphContent : <br />}
          </p>
        );
      case 'heading':
        const level = content.attrs?.level || 1;
        const headingTags = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
        const HeadingTag = headingTags[Math.max(0, Math.min(5, level - 1))] || 'h1';
        const headingText = extractTextContent(content.content);
        const savedHeadingAlign = content.attrs?.textAlign as string | undefined;
        const { dir: headingDir, textAlign: headingAlign } = getBlockDirection(
          headingText,
          savedHeadingAlign,
        );

        return React.createElement(
          HeadingTag,
          {
            key: keyPrefix,
            dir: headingDir,
            style: { textAlign: headingAlign },
          },
          renderTiptapContent(content.content, keyPrefix + '-h', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex)
        );
      case 'bulletList': {
        const bulletText = extractTextContent(content.content);
        const savedBulletListAlign = content.attrs?.textAlign as string | undefined;
        const { dir: bulletDir, textAlign: bulletAlign } = getBlockDirection(
          bulletText,
          savedBulletListAlign,
        );
        return (
          <ul
            key={keyPrefix}
            dir={bulletDir}
            style={{ textAlign: bulletAlign }}
          >
            {renderTiptapContent(content.content, keyPrefix + '-ul', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex)}
          </ul>
        );
      }
      case 'orderedList': {
        const orderedListText = extractTextContent(content.content);
        const savedOrderedListAlign = content.attrs?.textAlign as string | undefined;
        const { dir: orderedDir, textAlign: orderedAlign } = getBlockDirection(
          orderedListText,
          savedOrderedListAlign,
        );
        return (
          <ol
            key={keyPrefix}
            dir={orderedDir}
            style={{ textAlign: orderedAlign }}
          >
            {renderTiptapContent(content.content, keyPrefix + '-ol', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex)}
          </ol>
        );
      }
      case 'listItem': {
        const listItemText = extractTextContent(content.content);
        const savedListItemAlign = content.attrs?.textAlign as string | undefined;
        const { dir: listItemDir, textAlign: listItemAlign } = getBlockDirection(
          listItemText,
          savedListItemAlign,
        );
        return (
          <li
            key={keyPrefix}
            dir={listItemDir}
            style={{ textAlign: listItemAlign }}
          >
            {renderTiptapContent(content.content, keyPrefix + '-li', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex)}
          </li>
        );
      }
      case 'blockquote': {
        const blockquoteText = extractTextContent(content.content);
        const savedBlockquoteAlign = content.attrs?.textAlign as string | undefined;
        const { dir: blockquoteDir, textAlign: blockquoteAlign } = getBlockDirection(
          blockquoteText,
          savedBlockquoteAlign,
        );
        return (
          <blockquote
            key={keyPrefix}
            dir={blockquoteDir}
            style={{ textAlign: blockquoteAlign }}
          >
            {renderTiptapContent(content.content, keyPrefix + '-bq', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex)}
          </blockquote>
        );
      }
      case 'horizontalRule':
        return <hr key={keyPrefix} />;
      case 'hardBreak':
        return <br key={keyPrefix} />;
      default:
        return renderTiptapContent(content.content, keyPrefix + '-d', asClient, signaturePads, applicantPriceIndex, paymentPlanIndex, isReadOnly, placeholderIndex);
    }
  };

  // Add a helper to fill TipTap JSON with clientInputs
  function fillTiptapJsonWithInputs(content: any, clientInputs: { [key: string]: string }, keyPrefix = '', placeholderIndex?: { text: number; signature: number }): any {
    if (!placeholderIndex) placeholderIndex = { text: 0, signature: 0 };
    if (!content) return content;
    if (Array.isArray(content)) {
      // In fillTiptapJsonWithInputs, when recursing into an array, pass the SAME placeholderIndex object to all children (do NOT clone)
      return content.map((n, i) =>
        fillTiptapJsonWithInputs(
          n,
          clientInputs,
          keyPrefix + '-' + i,
          placeholderIndex // DO NOT CLONE
        )
      );
    }
    if (content.type === 'text' && content.text) {
      let newText = content.text;

      // Replace {{text:ID}} fields with actual client input values
      newText = newText.replace(/\{\{text:([^}]+)\}\}/g, (_m: string, id: string) => clientInputs[id] || '');

      // Replace {{signature:ID}} fields with signature data
      newText = newText.replace(/\{\{signature:([^}]+)\}\}/g, (_m: string, id: string) => clientInputs[id] || '[Signed]');

      // Replace {{date:ID}} fields with formatted date values
      newText = newText.replace(/\{\{date:([^}]+)\}\}/g, (_m: string, id: string) => {
        const dateValue = clientInputs[id] || '';
        if (!dateValue) return '';

        // Format date for display
        try {
          if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
            const date = new Date(dateValue + 'T00:00:00');
            if (!isNaN(date.getTime())) {
              return date.toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
              });
            }
          } else {
            const date = new Date(dateValue);
            if (!isNaN(date.getTime())) {
              return date.toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
              });
            }
          }
        } catch (e) {
          // If formatting fails, return the raw value
        }
        return dateValue;
      });

      return { ...content, text: newText };
    }
    if (content.content) {
      return { ...content, content: fillTiptapJsonWithInputs(content.content, clientInputs, keyPrefix, placeholderIndex) };
    }
    return content;
  }

  const ensureFeeAgreementReady = async (): Promise<boolean> => {
    if (isNonClientContractMode || feeAiWaivedRef.current) return true;
    const token = shareCheckTokenRef.current;
    const stillThisCheck = () => shareCheckTokenRef.current === token && !feeAiWaivedRef.current;
    const text = tiptapJsonToAiText(getCurrentContractSource());
    if (!text.trim()) {
      if (!stillThisCheck()) return feeAiWaivedRef.current;
      setFeePolicyError(null);
      setFeePolicyProof(proveFeeAgreementQuotes('', [], feePolicies));
      setFeePolicyModalOpen(true);
      return false;
    }
    try {
      const proof = await refreshFeePolicy(text);
      if (!stillThisCheck()) return feeAiWaivedRef.current;
      if (proof.ok) return true;
      setFeePolicyModalOpen(true);
      return false;
    } catch {
      if (!stillThisCheck()) return feeAiWaivedRef.current;
      setFeePolicyModalOpen(true);
      return false;
    }
  };

  const dismissFeePolicyModal = () => {
    shareCheckTokenRef.current += 1;
    setFeePolicyShareChecking(false);
    setFeePolicyModalOpen(false);
  };

  const continueWithoutAi = () => {
    feeAiWaivedRef.current = true;
    const retry = feeGateRetryRef.current;
    feeGateRetryRef.current = null;
    dismissFeePolicyModal();
    retry?.();
  };

  const runFeeAgreementCheck = async (): Promise<boolean> => {
    if (isNonClientContractMode || feeAiWaivedRef.current) return true;
    const token = shareCheckTokenRef.current;
    setFeePolicyError(null);
    setFeePolicyProof(null);
    setFeePolicyShareChecking(true);
    setFeePolicyModalOpen(true);
    const ready = await ensureFeeAgreementReady();
    if (shareCheckTokenRef.current !== token) return false;
    setFeePolicyShareChecking(false);
    return ready;
  };

  const confirmFeeAgreementForShare = async (): Promise<boolean> => {
    const token = shareCheckTokenRef.current;
    const ready = await runFeeAgreementCheck();
    if (shareCheckTokenRef.current !== token) return false;
    if (!ready) return false;
    setFeePolicyModalOpen(false);
    return true;
  };

  const openFeeAgreementCheck = async () => {
    const token = shareCheckTokenRef.current;
    await runFeeAgreementCheck();
    if (shareCheckTokenRef.current !== token) return;
    setFeePolicyShareChecking(false);
    setFeePolicyModalOpen(true);
  };

  /** Check policies and immediately insert/fix anything missing or only partially covered. */
  const autoFixFeePolicies = async () => {
    if (isNonClientContractMode || aiChatLoading || improvingContract || feePolicyChecking) return;
    if (!editor || !client || !contract) {
      toast.error('Open a contract draft first.');
      return;
    }

    setShowAiReviewPanel(true);
    if (!editing) {
      setEditing(true);
      editor.setEditable(true);
    }

    try {
      const text = tiptapJsonToAiText(getCurrentContractSource());
      if (!text.trim()) {
        toast.error('Contract is empty');
        return;
      }

      const proof = await refreshFeePolicy(text);
      const toFix = (proof.items || []).filter((item) => !item.present);
      if (toFix.length === 0) {
        toast.success(
          proof.items.length === 0
            ? 'No active policies to fix.'
            : 'All policies are already covered.',
        );
        return;
      }

      setFeePolicyModalOpen(false);
      await handleApplyAiRemarks(
        feeAgreementInsertPrompt(toFix),
        `Auto-fix ${toFix.length} fee-agreement ${toFix.length === 1 ? 'policy' : 'policies'}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not auto-fix the policies.');
    }
  };

  const contractShareMode = (): 'client' | 'employee' | 'firm' | 'recruitment' =>
    isRecruitmentMode || contract?.user_id
      ? 'recruitment'
      : isEmployeeMode || contract?.employee_id
        ? 'employee'
        : isFirmMode || contract?.external_firm_id
          ? 'firm'
          : 'client';

  const ensureContractPublicLink = async (): Promise<string | null> => {
    if (!contract) return null;
    const { publicToken, publicUrl } = await ensureContractPublicUrl({
      contractId: contract.id,
      publicToken: contract.public_token,
      mode: contractShareMode(),
    });
    if (contract.public_token !== publicToken) {
      setContract((prev: any) => (prev ? { ...prev, public_token: publicToken } : prev));
    }
    return publicUrl;
  };

  const copyPlainTextFallback = (text: string) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  };

  const handleShareContractLink = () => {
    if (!contract) return;
    feeGateRetryRef.current = () => handleShareContractLink();
    const readyPromise = confirmFeeAgreementForShare();
    const blocked = (error: unknown) => String((error as Error)?.message || error).includes('fee-check-blocked');

    const persistAndBuildUrl = async (): Promise<string> => {
      const { publicToken, publicUrl } = await ensureContractPublicUrl({
        contractId: contract.id,
        publicToken: contract.public_token,
        mode: contractShareMode(),
      });
      if (contract.public_token !== publicToken) {
        setContract((prev: any) => (prev ? { ...prev, public_token: publicToken } : prev));
      }
      return publicUrl;
    };

    const copyUrl = async (publicUrl: string) => {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(publicUrl);
          toast.success('Contract link copied to clipboard');
          return;
        } catch {
          // fall through to execCommand
        }
      }
      if (copyPlainTextFallback(publicUrl)) toast.success('Contract link copied to clipboard');
      else toast.error('Could not copy the link');
    };

    // ClipboardItem keeps the user-gesture alive across the fee-check modal.
    // Persist+verify runs inside that promise so we never copy a token that
    // only exists in local React state.
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      void navigator.clipboard
        .write([
          new ClipboardItem({
            'text/plain': (async () => {
              if (!(await readyPromise)) throw new Error('fee-check-blocked');
              const publicUrl = await persistAndBuildUrl();
              return new Blob([publicUrl], { type: 'text/plain' });
            })(),
          }),
        ])
        .then(() => {
          toast.success('Contract link copied to clipboard');
        })
        .catch((error) => {
          if (blocked(error)) return;
          void (async () => {
            try {
              if (!(await readyPromise)) return;
              await copyUrl(await persistAndBuildUrl());
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Could not create contract link');
            }
          })();
        });
      return;
    }

    void (async () => {
      try {
        if (!(await readyPromise)) return;
        await copyUrl(await persistAndBuildUrl());
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not create contract link');
      }
    })();
  };

  const seedContractContact = (): ContactInfo[] => {
    const email = String(contract?.contact_email || '').trim();
    const phone = String(contract?.contact_phone || '').trim();
    const mobile = String(contract?.contact_mobile || '').trim();
    if (!email && !phone && !mobile) return [];
    return [
      {
        id: -1,
        name: String(contract?.contact_name || client?.name || 'Recipient').trim() || 'Recipient',
        email: email || null,
        phone: phone || null,
        mobile: mobile || null,
        country_id: null,
        isMain: true,
      },
    ];
  };

  const openSendDrawer = async () => {
    feeGateRetryRef.current = () => {
      void openSendDrawer();
    };
    if (!(await ensureFeeAgreementReady())) return;
    setShowSendDrawer(true);
    if (!client || isNonClientContractMode) {
      setAvailableContacts(seedContractContact());
      return;
    }
    setLoadingContacts(true);
    try {
      const isLegacyLead = client.lead_type === 'legacy' || client.id?.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
        : client.id;
      const contacts = await fetchLeadContacts(leadId, isLegacyLead);
      setAvailableContacts(contacts.length > 0 ? contacts : seedContractContact());
    } catch (error) {
      console.error('Error fetching contacts:', error);
      setAvailableContacts(seedContractContact());
    } finally {
      setLoadingContacts(false);
    }
  };

  const handleContractTemplateSend = async (opts: {
    language: 'en' | 'he';
    channels: Array<'whatsapp' | 'email'>;
    recipients: Array<{
      id?: number | null;
      name?: string;
      email?: string | null;
      phone?: string | null;
      mobile?: string | null;
    }>;
  }) => {
    if (!contract) return;
    feeGateRetryRef.current = () => {
      void handleContractTemplateSend(opts);
    };
    if (!(await ensureFeeAgreementReady())) return;
    setSendingContract(true);
    try {
      const mode =
        isRecruitmentMode || contract.user_id
          ? 'recruitment'
          : isEmployeeMode || contract.employee_id
            ? 'employee'
            : isFirmMode || contract.external_firm_id
              ? 'firm'
              : 'client';
      const { publicToken, publicUrl } = await ensureContractPublicUrl({
        contractId: contract.id,
        publicToken: contract.public_token,
        mode,
      });
      if (!contract.public_token) {
        setContract((prev: any) => (prev ? { ...prev, public_token: publicToken } : prev));
      }

      const isLegacyLead =
        client?.lead_type === 'legacy' || String(client?.id || '').startsWith('legacy_');
      const leadId = isNonClientContractMode
        ? null
        : isLegacyLead
          ? String(client?.id || '').replace(/^legacy_/, '')
          : client?.id ?? contract.client_id ?? null;

      const result = await sendContractViaTemplates({
        contractId: contract.id,
        publicUrl,
        language: opts.language,
        channels: opts.channels,
        recipients: opts.recipients,
        clientName:
          (contract.contact_name && String(contract.contact_name).trim()) ||
          (client?.name && String(client.name).trim()) ||
          'Client',
        leadNumber: client?.lead_number || client?.manual_id || null,
        leadId,
        isLegacyLead: Boolean(isLegacyLead && !isNonClientContractMode),
      });

      const sent = result.results.filter((r) => r.ok).length;
      const failed = result.results.filter((r) => !r.ok && !r.skipped);
      const skipped = result.results.filter((r) => r.skipped);
      if (sent > 0) {
        toast.success(
          `Sent ${sent} message${sent === 1 ? '' : 's'}` +
            (result.whatsappTemplateName || result.emailTemplateName
              ? ` (${[result.whatsappTemplateName, result.emailTemplateName].filter(Boolean).join(', ')})`
              : ''),
        );
      }
      failed.forEach((item) => {
        toast.error(`${item.channel} to ${item.recipient}: ${item.error || 'Failed'}`);
      });
      if (sent === 0 && failed.length === 0 && skipped.length > 0) {
        toast.error('No phone or email on the selected contacts');
      }
      if (sent > 0) setShowSendDrawer(false);
    } catch (error: any) {
      if (error?.code === 'MAILBOX_NOT_CONNECTED' || error?.message === 'MAILBOX_NOT_CONNECTED') {
        toast.error('Connect your mailbox to send email');
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (user?.id) {
            const url = await getMailboxLoginUrl(user.id, window.location.href);
            if (url) window.location.assign(url);
          }
        } catch {
          // toast already shown
        }
        return;
      }
      toast.error(error?.message || 'Failed to send contract');
    } finally {
      setSendingContract(false);
    }
  };

  const openKioskAfterFeeCheck = () => {
    feeGateRetryRef.current = () => openKioskAfterFeeCheck();
    void (async () => {
      if (!(await confirmFeeAgreementForShare())) return;
      setShowKioskModal(true);
    })();
  };

  const handleMobileShare = async () => {
    if (!contract) return;
    feeGateRetryRef.current = () => {
      void handleMobileShare();
    };
    if (!canUseNativeWebShare()) {
      handleShareContractLink();
      return;
    }
    if (!(await confirmFeeAgreementForShare())) return;

    const publicUrl = await ensureContractPublicLink();
    if (!publicUrl) return;

    const clientName = contract?.contact_name || client?.name || 'Client';
    const contractTitle = `Contract for ${clientName} - Decker Pex Levi Law Offices`;
    const shareText = `You have been invited to review and sign a legal contract from Decker Pex Levi Law Offices. This is a secure link - please review the contract and sign if you agree to the terms.`;

    try {
      await shareOrCopyUrl({
        url: publicUrl,
        title: contractTitle,
        text: shareText,
        copiedMessage: 'Contract link copied to clipboard',
      });
    } catch {
      // shareOrCopyUrl already toasts copy failures
    }
  };

  // Add save state
  const [isSaving, setIsSaving] = useState(false);

  // Save customPricing to DB and refresh contract content
  const handleSaveCustomPricing = async () => {
    if (!contract || !customPricing) return;
    setIsSaving(true);
    try {
      await supabase.from('contracts').update({
        custom_pricing: customPricing,
        total_amount: customPricing.total_amount,
        applicant_count: customPricing.applicant_count,
      }).eq('id', contract.id);

      // Update local contract state
      setContract((prev: any) => ({ ...prev, custom_pricing: customPricing }));

      // Force refresh of contract content to reflect changes
      setRenderKey(prev => prev + 1);

      // Reset content hash to force useEffect to refresh content
      lastContentHashRef.current = '';

      // Refresh editor content immediately (works for both edit and readonly modes)
      if (editor && template) {
        const content = resolveContractBodyContent(contract, template);
        if (content) {
          try {
            let processedContent = normalizeTiptapContent(content);
            processedContent = JSON.parse(JSON.stringify(processedContent)); // Deep clone

            if (customPricing && client) {
              // Replace pricing and other placeholders but keep {{text}} and {{signature}} for the custom renderer
              processedContent = fillPlaceholdersInTiptapContent(processedContent, customPricing, client, contract, editing, { current: 0 });
            }

            // Clean up any empty nodes
            processedContent = cleanTiptapContent(processedContent);

            // Final validation before setting content
            if (!processedContent || processedContent.type !== 'doc') {
              processedContent = { type: 'doc', content: [] };
            }

            // Update editor content - this will refresh both edit and readonly views
            editor.commands.setContent(processedContent);
          } catch (error) {
            console.error('❌ Error refreshing editor content after save:', error);
          }
        }
      }

      alert('Pricing and payment plan saved! Contract content has been updated.');
    } catch (err) {
      alert('Failed to save. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  // Delete contract handler
  const handleDeleteContract = async () => {
    if (!contract) return;
    if (!window.confirm('Are you sure you want to delete this contract? This action cannot be undone.')) return;

    try {
      const { error } = await supabase
        .from('contracts')
        .delete()
        .eq('id', contract.id);

      if (error) {
        console.error('Error deleting contract:', error);
        alert(`Failed to delete contract: ${error.message}`);
        return;
      }

      alert('Contract deleted successfully.');

      // Navigate back to client page (full page nav so contract view unmounts)
      if (isFirmMode || contract.external_firm_id) {
        const fId = firmId || contract.external_firm_id;
        window.location.assign(
          fId ? `/reports/external-firms?firmId=${fId}` : '/reports/external-firms',
        );
      } else if (isRecruitmentMode || contract.user_id) {
        window.location.assign('/reports/hr-management?tab=recruitment');
      } else if (isEmployeeMode || contract.employee_id) {
        const empId = employeeId || contract.employee_id;
        window.location.assign(
          empId
            ? `/reports/hr-management/employees/${empId}?fileTab=documents`
            : '/reports/hr-management',
        );
      } else if (leadNumber) {
        window.location.assign(`/clients/${leadNumber}`);
      } else if (client?.id) {
        const clientLeadNumber = client.lead_number || client.id.toString().replace('legacy_', '');
        window.location.assign(`/clients/${clientLeadNumber}`);
      } else {
        window.location.assign('/clients');
      }
    } catch (err: any) {
      console.error('Exception deleting contract:', err);
      alert(`Failed to delete contract: ${err.message || 'Unknown error'}`);
    }
  };

  // Render signed contract content (already filled-in by client)
  const renderSignedContractContent = (content: any, keyPrefix = ''): React.ReactNode => {
    if (!content) return null;
    if (Array.isArray(content)) {
      return content.map((n, i) => renderSignedContractContent(n, keyPrefix + '-' + i));
    }
    if (content.type === 'text') {
      let text = content.text;
      text = fillAllPlaceholders(text, customPricing, client, contract);

      // Handle both {{text}}, {{date}}, and {{signature}} placeholders that might still be in signed contracts
      if (text && /\{\{(text|date|signature)(:[^}]+)?\}\}/.test(text)) {
        const parts = [];
        let lastIndex = 0;
        // Match date FIRST, then signature, then text to prevent confusion
        const regex = /({{date(:[^}]+)?}}|{{signature(:[^}]+)?}}|{{text(:[^}]+)?}}|\n)/g;
        let match;
        while ((match = regex.exec(text)) !== null) {
          if (match.index > lastIndex) {
            const normalText = text.slice(lastIndex, match.index);
            parts.push(normalText);
          }
          const placeholder = match[1];
          const dateMatch = placeholder.match(/^{{date(:[^}]+)?}}$/);
          const textMatch = placeholder.match(/^{{text(:[^}]+)?}}$/);
          const sigMatch = placeholder.match(/^{{signature(:[^}]+)?}}$/);

          // Handle date fields first
          if (dateMatch) {
            const id = dateMatch[1] ? dateMatch[1].substring(1) : null;

            // Try to find the date value in clientInputs
            // The ID from placeholder might be like "date-1" or just a number
            let dateValue = '';

            if (id) {
              // Try exact match first
              dateValue = clientInputs[id] || '';

              // If no exact match, try variations
              if (!dateValue) {
                // Try with different ID formats
                const variations = [
                  `date-${id}`,
                  id.replace(/^date-/, ''),
                  id,
                  ...Object.keys(clientInputs).filter(key =>
                    key.includes(id) || id.includes(key)
                  )
                ];

                for (const variant of variations) {
                  if (clientInputs[variant]) {
                    dateValue = clientInputs[variant];
                    break;
                  }
                }
              }
            }

            // If still no value, try to find any date field
            if (!dateValue) {
              const dateKeys = Object.keys(clientInputs).filter(key =>
                key.toLowerCase().includes('date')
              );

              const stableDateKeys = dateKeys
                .filter((k) => typeof clientInputs[k] === 'string' && String(clientInputs[k]).trim() !== '')
                .sort((a, b) => {
                  const an = Number(a.match(/\d+/)?.[0] ?? Number.POSITIVE_INFINITY);
                  const bn = Number(b.match(/\d+/)?.[0] ?? Number.POSITIVE_INFINITY);
                  return an - bn;
                });

              if (stableDateKeys.length > 0) {
                // If placeholder has no id (e.g. {{date}}), prefer the canonical date-1 key if present,
                // otherwise use the smallest numeric date-* key.
                const preferred =
                  stableDateKeys.find((k) => k === 'date-1') ??
                  stableDateKeys.find((k) => /^date-\d+$/.test(k)) ??
                  stableDateKeys[0];
                dateValue = clientInputs[preferred];
              } else if (dateKeys.length === 1) {
                // Only one date-like key (even if empty) — use it.
                dateValue = clientInputs[dateKeys[0]];
              } else if (dateKeys.length > 1 && id) {
                // Multiple keys and we have an id — attempt numeric match.
                const numericMatch = id.match(/\d+/);
                if (numericMatch) {
                  const numId = numericMatch[0];
                  const matchingKey = dateKeys.find(key => key.includes(numId));
                  if (matchingKey) dateValue = clientInputs[matchingKey];
                }
              }
            }

            let displayDate = '';

            // Format date for display
            if (dateValue) {
              if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
                // Already in YYYY-MM-DD format, convert to readable format
                try {
                  const date = new Date(dateValue + 'T00:00:00'); // Add time to avoid timezone issues
                  if (!isNaN(date.getTime())) {
                    displayDate = date.toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric'
                    });
                  }
                } catch (e) {
                  displayDate = dateValue;
                }
              } else {
                try {
                  const date = new Date(dateValue);
                  if (!isNaN(date.getTime())) {
                    displayDate = date.toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric'
                    });
                  }
                } catch (e) {
                  displayDate = dateValue;
                }
              }
            }

            // For signed contracts, show the formatted date
            parts.push(
              <span
                key={id || 'date-field'}
                className="inline-block bg-green-50 border-2 border-green-300 rounded-lg px-3 py-2 mx-1 text-sm font-medium text-green-800 min-w-[150px]"
              >
                {displayDate || dateValue || '[No date provided]'}
              </span>
            );
          } else if (textMatch) {
            const id = textMatch[1] ? textMatch[1].substring(1) : 'text-input';
            const clientValue = clientInputs[id] || '[No input provided]';
            // For signed contracts, show the actual client input value
            parts.push(
              <span key={id} className="inline-block bg-green-50 border-2 border-green-300 rounded-lg px-3 py-2 mx-1 text-sm font-medium text-green-800 min-w-[150px]">
                {clientValue}
              </span>
            );
          } else if (sigMatch) {
            const id = sigMatch[1] ? sigMatch[1].substring(1) : 'signature';
            // Try to find signature data by ID
            let signatureData = clientInputs[id];

            // If not found by exact ID, try variations (e.g., signature-1, signature-0)
            if (!signatureData) {
              // Try to find any signature field in clientInputs
              const signatureKeys = Object.keys(clientInputs).filter(key =>
                key.toLowerCase().includes('signature') && clientInputs[key] && clientInputs[key].startsWith('data:image/')
              );

              // If there's only one signature, use it
              if (signatureKeys.length === 1) {
                signatureData = clientInputs[signatureKeys[0]];
              } else if (signatureKeys.length > 0) {
                // Multiple signatures - try to match by numeric part of ID
                const numericMatch = id.match(/\d+/);
                if (numericMatch) {
                  const numId = numericMatch[0];
                  const matchingKey = signatureKeys.find(key => key.includes(numId));
                  if (matchingKey) {
                    signatureData = clientInputs[matchingKey];
                  } else {
                    // Use the first signature if no numeric match
                    signatureData = clientInputs[signatureKeys[0]];
                  }
                } else {
                  // Use the first signature if no numeric ID
                  signatureData = clientInputs[signatureKeys[0]];
                }
              }
            }

            // For signed contracts, show the actual signature if available
            if (signatureData && signatureData.startsWith('data:image/')) {
              parts.push(
                <span key={id} className="inline-flex items-center gap-4 mx-1">
                  <span className="inline-block">
                    <img
                      src={signatureData}
                      alt="Client Signature"
                      style={{ width: 150, height: 60, display: 'block', borderRadius: 4, border: '1px solid #ccc' }}
                    />
                  </span>
                  {/* Stamp image */}
                  <div className="flex-shrink-0">
                    <img
                      src="/חתימה מסמכים (5).png"
                      alt="Stamp"
                      className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                    />
                  </div>
                </span>
              );
            } else {
              parts.push(
                <span key={id} className="inline-flex items-center gap-4 mx-1">
                  <span className="inline-block bg-blue-50 border-2 border-blue-300 rounded-lg px-3 py-2 text-sm font-medium text-blue-800">
                    ✓ [Client Signature]
                  </span>
                  {/* Stamp image */}
                  <div className="flex-shrink-0">
                    <img
                      src="/חתימה מסמכים (5).png"
                      alt="Stamp"
                      className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                    />
                  </div>
                </span>
              );
            }
          } else if (placeholder === '\n') {
            parts.push(<br key={keyPrefix + '-br-' + match.index} />);
          }
          lastIndex = match.index + match[1].length;
        }
        if (lastIndex < text.length) {
          parts.push(text.slice(lastIndex));
        }
        return parts;
      }

      // Handle base64 image data that might be directly in the text (for signatures)
      if (text && text.includes('data:image/png;base64,')) {
        const parts = [];
        let lastIndex = 0;
        const regex = /(data:image\/png;base64,[A-Za-z0-9+/=]+)/g;
        let match;
        while ((match = regex.exec(text)) !== null) {
          if (match.index > lastIndex) {
            const normalText = text.slice(lastIndex, match.index);
            parts.push(normalText);
          }
          const imageData = match[1];
          parts.push(
            <span key={keyPrefix + '-img-' + match.index} className="inline-flex items-center gap-4 mx-1">
              <span className="inline-block">
                <img
                  src={imageData}
                  alt="Signature"
                  style={{ width: 150, height: 60, display: 'block', borderRadius: 4, border: '1px solid #ccc' }}
                />
              </span>
              {/* Stamp image */}
              <div className="flex-shrink-0">
                <img
                  src="/חתימה מסמכים (5).png"
                  alt="Stamp"
                  className="block h-20 w-auto max-w-[100px] object-contain sm:h-24 sm:max-w-[120px] md:h-[150px] md:max-w-[250px]"
                />
              </div>
            </span>
          );
          lastIndex = match.index + match[1].length;
        }
        if (lastIndex < text.length) {
          parts.push(text.slice(lastIndex));
        }
        return parts.length > 0 ? parts : text;
      }

      // Handle payment plan placeholders
      if (text && text.includes('{{payment_plan_row}}') && customPricing && customPricing.payment_plan) {
        const parts = [];
        let lastIndex = 0;
        const regex = /\{\{payment_plan_row\}\}/g;
        let match;
        let rowIndex = 0;
        while ((match = regex.exec(text)) !== null) {
          if (match.index > lastIndex) {
            parts.push(text.slice(lastIndex, match.index));
          }
          const row = customPricing.payment_plan[rowIndex];
          if (row) {
            // Handle the new value format "value + VAT" or just "value"
            let displayValue = '0';
            if (row.value) {
              if (typeof row.value === 'string' && row.value.includes('+')) {
                // Parse "value + VAT" format
                const parts = row.value.split('+').map((part: string) => parseFloat(part.trim()) || 0);
                const totalValue = parts.reduce((sum: number, part: number) => sum + part, 0);
                displayValue = totalValue.toLocaleString();
              } else {
                // Handle numeric value or simple string
                const numValue = parseFloat(row.value) || 0;
                displayValue = numValue.toLocaleString();
              }
            }

            parts.push(
              <span key={keyPrefix + '-pprow-' + rowIndex} className="inline-block text-black font-medium border-b-2 border-black">
                {row.percent}% {rowIndex === 0 && row.due_date ? `(${row.due_date}) ` : ''}= {customPricing.currency} {displayValue}
              </span>
            );
          }
          rowIndex++;
          lastIndex = match.index + match[0].length;
        }
        if (lastIndex < text.length) {
          parts.push(text.slice(lastIndex));
        }
        return parts.length > 0 ? parts : text;
      }

      // Replace pricing placeholders with actual values
      if (text && customPricing && customPricing.pricing_tiers) {
        const currency = customPricing.currency || 'USD';
        const tierStructure = [
          { key: '1', label: 'For one applicant' },
          { key: '2', label: 'For 2 applicants' },
          { key: '3', label: 'For 3 applicants' },
          { key: '4-7', label: 'For 4-7 applicants' },
          { key: '8-9', label: 'For 8-9 applicants' },
          { key: '10-15', label: 'For 10-15 applicants' },
          { key: '16+', label: 'For 16 applicants or more' }
        ];

        tierStructure.forEach(tier => {
          const lineRegex = new RegExp(`(${tier.label}[^\\n]*?):?\\s*\\{\\{price_per_applicant\\}\\}`, 'g');
          text = text.replace(lineRegex, `$1: ${currency} ${(customPricing.pricing_tiers[tier.key] || 0).toLocaleString()}`);
        });
      }

      // Replace other placeholders
      text = fillAllPlaceholders(text, customPricing, client, contract);

      // Apply text formatting
      if (content.marks && content.marks.length > 0) {
        const formattedText = content.marks.reduce((acc: any, mark: any) => {
          if (mark.type === 'bold') return <b key={keyPrefix}>{acc}</b>;
          if (mark.type === 'italic') return <i key={keyPrefix}>{acc}</i>;
          if (mark.type === 'underline') return <u key={keyPrefix}>{acc}</u>;
          if (mark.type === 'strike') return <s key={keyPrefix}>{acc}</s>;
          return acc;
        }, text);

        // Handle line breaks after formatting, including bold/italic runs.
        if (typeof text === 'string' && text.includes('\n')) {
          const lines = text.split('\n');
          const broken = lines.map((line: string, index: number) => (
            <React.Fragment key={keyPrefix + '-line-' + index}>
              {index > 0 && <br />}
              {line}
            </React.Fragment>
          ));
          return content.marks && content.marks.length > 0
            ? content.marks.reduce((acc: any, mark: any) => {
                if (mark.type === 'bold') return <b key={keyPrefix}>{acc}</b>;
                if (mark.type === 'italic') return <i key={keyPrefix}>{acc}</i>;
                if (mark.type === 'underline') return <u key={keyPrefix}>{acc}</u>;
                if (mark.type === 'strike') return <s key={keyPrefix}>{acc}</s>;
                return acc;
              }, broken)
            : broken;
        }
        return formattedText;
      }

      // Handle line breaks in plain text
      if (text && text.includes('\n')) {
        const lines = text.split('\n');
        return lines.map((line: string, index: number) => (
          <React.Fragment key={keyPrefix + '-line-' + index}>
            {index > 0 && <br />}
            {line}
          </React.Fragment>
        ));
      }
      return text;
    }

    switch (content.type) {
      case 'paragraph': {
        const paragraphContent = renderSignedContractContent(content.content, keyPrefix + '-p');
        const hasContent = Array.isArray(paragraphContent)
          ? paragraphContent.some((node) => node != null && node !== false && node !== '')
          : Boolean(paragraphContent && (typeof paragraphContent === 'string' ? paragraphContent.length > 0 : true));
        const visibleContent = hasContent ? paragraphContent : <br />;
        // Check if paragraph contains input fields (React elements)
        const hasInputFields = React.isValidElement(visibleContent) ||
          (Array.isArray(visibleContent) && visibleContent.some(item => React.isValidElement(item)));

        const paragraphText = extractTextContent(content.content);
        const savedSignedAlign = content.attrs?.textAlign as string | undefined;
        const { dir: signedDir, textAlign: signedAlign } = getBlockDirection(
          paragraphText,
          savedSignedAlign,
        );
        const styleProps = {
          dir: signedDir,
          style: { textAlign: signedAlign } as React.CSSProperties,
        };

        if (hasInputFields) {
          // Use div instead of p to avoid DOM nesting issues with input fields
          return <div key={keyPrefix} className="mb-3" {...styleProps}>{visibleContent}</div>;
        }
        return <p key={keyPrefix} className="mb-3" {...styleProps}>{visibleContent}</p>;
      }
      case 'heading': {
        const level = content.attrs?.level || 1;
        const headingTags = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
        const HeadingTag = headingTags[Math.max(0, Math.min(5, level - 1))] || 'h1';
        const headingText = extractTextContent(content.content);
        const savedSignedHeadingAlign = content.attrs?.textAlign as string | undefined;
        const { dir: signedHeadingDir, textAlign: signedHeadingAlign } = getBlockDirection(
          headingText,
          savedSignedHeadingAlign,
        );

        return React.createElement(
          HeadingTag,
          {
            key: keyPrefix,
            dir: signedHeadingDir,
            style: { textAlign: signedHeadingAlign },
          },
          renderSignedContractContent(content.content, keyPrefix + '-h')
        );
      }
      case 'bulletList': {
        const bulletText = extractTextContent(content.content);
        const savedSignedBulletListAlign = content.attrs?.textAlign as string | undefined;
        const { dir: signedBulletDir, textAlign: signedBulletAlign } = getBlockDirection(
          bulletText,
          savedSignedBulletListAlign,
        );
        return (
          <ul
            key={keyPrefix}
            dir={signedBulletDir}
            style={{ textAlign: signedBulletAlign }}
          >
            {renderSignedContractContent(content.content, keyPrefix + '-ul')}
          </ul>
        );
      }
      case 'orderedList': {
        const orderedText = extractTextContent(content.content);
        const savedSignedOrderedListAlign = content.attrs?.textAlign as string | undefined;
        const { dir: signedOrderedDir, textAlign: signedOrderedAlign } = getBlockDirection(
          orderedText,
          savedSignedOrderedListAlign,
        );
        return (
          <ol
            key={keyPrefix}
            dir={signedOrderedDir}
            style={{ textAlign: signedOrderedAlign }}
          >
            {renderSignedContractContent(content.content, keyPrefix + '-ol')}
          </ol>
        );
      }
      case 'listItem': {
        const listItemText = extractTextContent(content.content);
        const savedSignedListItemAlign = content.attrs?.textAlign as string | undefined;
        const { dir: signedListItemDir, textAlign: signedListItemAlign } = getBlockDirection(
          listItemText,
          savedSignedListItemAlign,
        );
        return (
          <li
            key={keyPrefix}
            dir={signedListItemDir}
            style={{ textAlign: signedListItemAlign }}
          >
            {renderSignedContractContent(content.content, keyPrefix + '-li')}
          </li>
        );
      }
      case 'blockquote': {
        const blockquoteText = extractTextContent(content.content);
        const savedSignedBlockquoteAlign = content.attrs?.textAlign as string | undefined;
        const { dir: signedBlockquoteDir, textAlign: signedBlockquoteAlign } = getBlockDirection(
          blockquoteText,
          savedSignedBlockquoteAlign,
        );
        return (
          <blockquote
            key={keyPrefix}
            dir={signedBlockquoteDir}
            style={{ textAlign: signedBlockquoteAlign }}
          >
            {renderSignedContractContent(content.content, keyPrefix + '-bq')}
          </blockquote>
        );
      }
      case 'horizontalRule':
        return <hr key={keyPrefix} />;
      case 'hardBreak':
        return <br key={keyPrefix} />;
      default:
        return renderSignedContractContent(content.content, keyPrefix + '-d');
    }
  };

  // Refresh contract data to get the latest signed contract content
  const handleRefreshContract = async () => {
    if (!contract) return;
    setLoading(true);
    try {
      const { data: refreshedContract, error } = await supabase
        .from('contracts')
        .select(`
          *,
          contract_templates (
            id,
            name,
            content
          )
        `)
        .eq('id', contract.id)
        .single();

      if (error) throw error;

      setContract(refreshedContract);
      const joinedTemplate = unwrapTemplateRelation(refreshedContract.contract_templates);
      let templateData = joinedTemplate;
      if (templateData?.content) {
        const snapshotted = await ensurePerEntityContractContentSnapshot({
          contract: refreshedContract,
          templateContent: templateData.content,
        });
        if (snapshotted !== refreshedContract) {
          setContract(snapshotted);
        }
      }
      if (templateData) {
        setTemplate({
          ...templateData,
          content: templateData.content
            ? preprocessTemplatePlaceholders(templateData.content)
            : templateData.content,
        });
      } else {
        setTemplate(joinedTemplate);
      }

      // Load client inputs if available
      if (refreshedContract.client_inputs) {
        console.log('ContractPage: Refreshing client inputs:', refreshedContract.client_inputs);
        setClientInputs(refreshedContract.client_inputs);
      }

      setRenderKey(prev => prev + 1); // Force re-render

      if (refreshedContract.status === 'signed') {

      }
    } catch (error) {
      console.error('Error refreshing contract:', error);
    } finally {
      setLoading(false);
    }
  };

  // Print contract handler
  const handlePrint = () => {
    window.print();
  };

  // Download PDF handler
  const handleDownloadPDF = async () => {
    if (!contractContentRef.current) return;
    setPdfLoading(true);
    const clientName = (contract && contract.contact_name) ? contract.contact_name : (client?.name || 'Client');
    const filename = `contract-${clientName.replace(/[^a-z0-9]/gi, '-').toLowerCase()}-${contract.id}.pdf`;

    try {
      // Clone and pre-process the element to convert all colors to RGB
      const elementToPrint = contractContentRef.current.cloneNode(true) as HTMLElement;
      elementToPrint.id = 'contract-print-area-pdf';

      // Add to DOM temporarily for processing
      elementToPrint.style.position = 'absolute';
      elementToPrint.style.left = '-9999px';
      elementToPrint.style.top = '0';
      elementToPrint.style.visibility = 'hidden';
      document.body.appendChild(elementToPrint);

      // Convert all computed styles to inline RGB styles
      const convertColorsToRGB = (el: HTMLElement) => {
        try {
          const computed = window.getComputedStyle(el);

          // Convert background colors
          const bgColor = computed.backgroundColor;
          if (bgColor && bgColor !== 'rgba(0, 0, 0, 0)' && bgColor !== 'transparent') {
            el.style.setProperty('background-color', bgColor, 'important');
          }

          // Remove gradient backgrounds
          if (computed.backgroundImage && computed.backgroundImage !== 'none') {
            el.style.setProperty('background-image', 'none', 'important');
            if (!bgColor || bgColor === 'rgba(0, 0, 0, 0)' || bgColor === 'transparent') {
              el.style.setProperty('background-color', '#ffffff', 'important');
            }
          }

          // Convert text colors
          const textColor = computed.color;
          if (textColor) {
            el.style.setProperty('color', textColor, 'important');
          }

          // Process children
          Array.from(el.children).forEach(child => {
            convertColorsToRGB(child as HTMLElement);
          });
        } catch (e) {
          // Ignore errors for individual elements
        }
      };

      // Wait for clone to be in DOM, then process
      setTimeout(() => {
        convertColorsToRGB(elementToPrint);

        // Add CSS to override any remaining problematic styles
        const styleOverride = document.createElement('style');
        styleOverride.id = 'pdf-style-override';
        styleOverride.textContent = `
          #contract-print-area-pdf * {
            background-image: none !important;
          }
          #contract-print-area-pdf [class*="gradient"] {
            background: #ffffff !important;
            background-color: #ffffff !important;
            background-image: none !important;
          }
        `;
        document.head.appendChild(styleOverride);

        // Wait a bit more for styles to apply
        setTimeout(() => {
          html2pdf(elementToPrint, {
            margin: [10, 10, 10, 10],
            filename: filename,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: {
              scale: 2,
              useCORS: true,
              logging: false
            },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
          }).then(() => {
            cleanup();
            setPdfLoading(false);
          }).catch((error: any) => {
            cleanup();
            throw error;
          });
        }, 200);
      }, 100);

      const cleanup = () => {
        if (elementToPrint.parentNode) {
          document.body.removeChild(elementToPrint);
        }
        const styleEl = document.getElementById('pdf-style-override');
        if (styleEl) {
          document.head.removeChild(styleEl);
        }
      };

    } catch (error: any) {
      console.error('Error generating PDF:', error);
      setPdfLoading(false);

      // Suggest using print instead
      if (confirm('PDF generation failed due to unsupported color formats. Would you like to use the Print dialog instead? (You can save as PDF from there)')) {
        handlePrint();
      } else {
        alert('Failed to generate PDF. Please try using the Print button and save as PDF from the print dialog.');
      }
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-white flex items-center justify-center">
      <div className="text-center">
        <div className="loading loading-spinner loading-lg text-primary"></div>
        <p className="mt-4 text-gray-600">Loading contract...</p>
      </div>
    </div>
  );

  if (!contract) return (
    <div className="min-h-screen bg-white flex items-center justify-center">
      <div className="text-center max-w-md">
        <div className="bg-white rounded-lg shadow-lg border border-gray-200 p-8">
          <h2 className="text-2xl font-bold text-gray-900 mb-4">No Contract Found</h2>
          <p className="text-gray-600 mb-6">
            No contract has been created for client <strong>{client.name}</strong> yet.
          </p>
          <div className="flex gap-3 justify-center">
            <button
              type="button"
              onClick={goToLeadPage}
              className="btn btn-outline"
            >
              Back to Client
            </button>
            <button
              type="button"
              onClick={() => { window.location.assign(`${getLeadPagePath()}?tab=contact`); }}
              className="btn btn-primary"
            >
              Create Contract
            </button>
          </div>
        </div>
      </div>
    </div>
  );


  const status = contract ? (contractStatuses[contract.id]?.status || contract.status) : 'draft';
  const aiReviewOpen = showAiReviewPanel && status !== 'signed';

  // Before the return statement in ContractPage, define VAT logic
  const archivalFee = customPricing?.archival_research_fee || 0;
  const baseTotal = (customPricing?.total_amount || 0) + archivalFee;
  const isIsraeli = contract?.client_country === '₪' || customPricing?.currency === '₪';
  const vatAmount = isIsraeli ? Math.round(baseTotal * 0.18 * 100) / 100 : 0;
  const discountAmount = customPricing?.discount_amount || 0;
  const finalAmountWithVat = baseTotal + vatAmount - discountAmount;

  // In the side panel and contract, show total as final_amount + archival_research_fee
  const totalWithArchival = (customPricing?.final_amount || 0) + (customPricing?.archival_research_fee || 0);

  const mainContactDisplay =
    (contract?.contact_name && String(contract.contact_name).trim()) ||
    (client?.name && String(client.name).trim()) ||
    '—';

  const barCategory = client ? getCategoryDisplayName(client.category_id, client.category) : '';
  const barTopic = client?.topic?.trim() || '';

  // Employee / firm contracts: show avatar, hide Lead meta
  const isEmployeeContractView =
    isEmployeeMode ||
    Boolean(employeeId) ||
    Boolean(contract?.employee_id) ||
    client?.lead_type === 'employee' ||
    String(client?.id ?? '').startsWith('employee_');

  const isFirmContractView =
    isFirmMode ||
    Boolean(firmId) ||
    Boolean(contract?.external_firm_id) ||
    client?.lead_type === 'firm' ||
    String(client?.id ?? '').startsWith('firm_');

  const isNonClientContractView = isEmployeeContractView || isFirmContractView;

  const headerEmployeeId =
    employeeId ||
    (contract?.employee_id ? Number(contract.employee_id) : null) ||
    (String(client?.id ?? '').startsWith('employee_')
      ? Number(String(client.id).replace('employee_', ''))
      : null);

  const headerProfilePhotoUrl =
    (client as { photo_url?: string | null } | null)?.photo_url ||
    (isEmployeeContractView
      ? getEmployeeById(headerEmployeeId)?.photo_url || getEmployeeById(headerEmployeeId)?.photo
      : null) ||
    null;

  const backButtonLabel = isFirmContractView
    ? 'Back to firm'
    : isEmployeeContractView
      ? 'Back to documents'
      : 'Back to lead';

  const openCallContactPicker = async () => {
    if (!client) return;
    setShowCallContactModal(true);
    setLoadingContacts(true);
    try {
      const isLegacyLead = client.lead_type === 'legacy' || client.id?.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
        : client.id;
      const contacts = await fetchLeadContacts(leadId, isLegacyLead);
      const contactsWithPhone = contacts.filter(
        (c) => (c.phone || c.mobile) && (c.phone?.trim() || c.mobile?.trim()),
      );
      setAvailableContacts(contactsWithPhone.length > 0 ? contactsWithPhone : contacts);
    } catch (error) {
      console.error('Error fetching contacts:', error);
      setAvailableContacts([]);
    } finally {
      setLoadingContacts(false);
    }
  };

  const openEmailContactPicker = async () => {
    if (!client) return;
    setShowEmailContactModal(true);
    setLoadingContacts(true);
    try {
      const isLegacyLead = client.lead_type === 'legacy' || client.id?.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
        : client.id;
      const contacts = await fetchLeadContacts(leadId, isLegacyLead);
      const contactsWithEmail = contacts.filter((c) => c.email && c.email.trim());
      setAvailableContacts(contactsWithEmail.length > 0 ? contactsWithEmail : contacts);
    } catch (error) {
      console.error('Error fetching contacts:', error);
      setAvailableContacts([]);
    } finally {
      setLoadingContacts(false);
    }
  };

  return (
    <div className="contract-studio min-h-screen print:bg-white">
      {editing && editor ? (
        <div className={`print-hide sticky top-0 z-[45] px-3 pt-2 sm:px-4 sm:pt-3 ${aiReviewOpen ? 'md:pr-[28rem]' : ''}`}>
          <ContractEditorToolbar editor={editor} />
        </div>
      ) : (
      <div
        className="print-hide relative z-[45] bg-gray-100 md:sticky md:top-0"
      >
        <div className="flex items-center gap-2 px-3 py-2 sm:gap-3 sm:px-5">
          <button
            type="button"
            onClick={goToLeadPage}
            className="btn btn-ghost btn-sm h-8 min-h-8 gap-1 rounded-full border-0 px-2 text-xs font-medium text-gray-700 hover:bg-gray-200 print-hide sm:px-2.5"
            title={backButtonLabel}
          >
            <ArrowLeftIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{backButtonLabel}</span>
          </button>
          <span className="hidden h-3 w-px shrink-0 bg-gray-300 sm:block" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-2.5">
            {isNonClientContractView ? (
              <>
                {headerProfilePhotoUrl ? (
                  <img
                    src={headerProfilePhotoUrl}
                    alt={mainContactDisplay}
                    className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-gray-200"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                      const fallback = e.currentTarget.nextElementSibling as HTMLElement | null;
                      if (fallback) fallback.classList.remove('hidden');
                    }}
                  />
                ) : null}
                <div
                  className={`${headerProfilePhotoUrl ? 'hidden' : ''} flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                    isFirmContractView
                      ? 'bg-sky-100 text-sky-700 ring-1 ring-sky-200'
                      : 'bg-violet-100 text-violet-700 ring-1 ring-violet-200'
                  }`}
                  title={mainContactDisplay}
                >
                  {getEmployeeInitials(mainContactDisplay) || '—'}
                </div>
              </>
            ) : null}
            <p className="min-w-0 truncate text-[15px] font-medium tracking-tight text-gray-900">{mainContactDisplay}</p>
            {!isNonClientContractView ? (
              <p className="hidden shrink-0 font-mono text-[13px] tabular-nums tracking-wide text-gray-500 sm:block">
                #{renderLeadNumber()}
              </p>
            ) : null}
            {barCategory ? (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-gray-200 px-3 py-1 text-xs font-medium text-gray-700">
                <TagIcon className="h-4 w-4 shrink-0 text-gray-500" aria-hidden />
                <span>{barCategory}</span>
              </span>
            ) : null}
            {barTopic ? (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-gray-200 px-3 py-1 text-xs font-medium text-gray-700">
                <DocumentTextIcon className="h-4 w-4 shrink-0 text-gray-500" aria-hidden />
                <span>{barTopic}</span>
              </span>
            ) : null}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {contract?.created_at ? (
              <span className="inline-flex items-center gap-1.5 text-xs tracking-wide text-gray-500 sm:text-sm">
                <CalendarIcon className="h-4 w-4 shrink-0" />
                <span>{new Date(contract.created_at).toLocaleDateString()}</span>
              </span>
            ) : null}
            {status === 'signed' ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gray-200 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-gray-700">
                <CheckIcon className="h-3 w-3 shrink-0" />
                Signed
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-gray-200 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-gray-700">
                Draft
              </span>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Main Content */}
      <div
        className={`print-content-wrapper w-full bg-transparent px-2 py-6 pb-24 transition-[padding] duration-300 sm:px-4 sm:py-8 sm:pb-24 print:bg-transparent ${
          aiReviewOpen ? 'md:pr-[28rem]' : ''
        }`}
      >
        <div className="relative min-h-[60vh]">
          <div className="flex w-full justify-center">
            <div
              ref={contractContentRef}
              id="contract-print-area"
              className="contract-a4-page relative min-w-0 text-gray-900 leading-[1.75] print:max-w-none print:rounded-none print:border-0 print:shadow-none [&_.ProseMirror_p]:mb-3 [&_p]:mb-3 text-sm sm:text-[15px] [&_*]:text-sm sm:[&_*]:text-[15px]"
            >
              {editing ? (
                <>
                  {/* Render editor content - placeholders show as plain text in edit mode */}
                  <div
                    key={`edit-content-${editorContentKey}-${renderKey}`}
                    style={{
                      position: 'relative',
                      minHeight: '400px',
                      width: '100%',
                      maxWidth: '100%',
                      minWidth: 0,
                    }}
                  >
                    <EditorContent editor={editor} />
                  </div>
                </>
              ) : status === 'signed' ? (
                // For signed contracts, show the filled-in content using custom rendering
                // Wrap in ProseMirror class to match edit mode styling
                <div
                  className="ProseMirror contract-page-prosemirror"
                  key={`signed-${renderKey}-${customPricing?.final_amount}-${customPricing?.applicant_count}`}
                  dir={
                    isRTL(
                      extractTextContent(
                        contract?.custom_content || resolveContractBodyContent(contract, template),
                      ),
                    )
                      ? 'rtl'
                      : 'ltr'
                  }
                  style={{ minHeight: '100%' }}
                >
                  {contract.status === 'signed' && contract.custom_content ? (
                    (() => {
                      console.log('🔍 Signed contract.custom_content:', contract.custom_content);
                      return renderSignedContractContent(contract.custom_content);
                    })()
                  ) : (
                    (() => {
                      const body = resolveContractBodyContent(contract, template);
                      console.log('🎯 Rendering contract body from template/custom:', body);
                      return renderTiptapContent(body, '', false, undefined, undefined, undefined, true, { text: 0, signature: 0 });
                    })()
                  )}
                </div>
              ) : (
                // For non-signed contracts, use renderTiptapContent to show placeholders as input fields
                // Key includes pricing tiers hash to force re-render when any tier price changes
                // Wrap in ProseMirror class to match edit mode styling
                <div
                  className="ProseMirror contract-page-prosemirror"
                  key={`readonly-${renderKey}-${template?.id || 'no-template'}-${contract?.template_id || contract?.custom_pricing?.legacy_template_id || 'no-id'}-${customPricing?.final_amount || 0}-${customPricing?.applicant_count || 0}-${customPricing?.pricing_tiers ? Object.values(customPricing.pricing_tiers).join('-') : ''}`}
                  dir="auto"
                  style={{ minHeight: '100%' }}
                >
                  {(() => {
                    // #region agent log
                    const debugContractRenderStarted = performance.now();
                    // #endregion
                    // Draft employee contracts follow live template; others prefer saved custom_content
                    let contentToRender = normalizeTiptapContent(resolveContractBodyContent(contract, template));
                    let readonlyKey = '';

                    if (contentToRender) {
                      const contentStr = JSON.stringify(contentToRender);
                      let contentStamp = contentStr.length;
                      for (let i = 0; i < contentStr.length; i += 48) {
                        contentStamp = (contentStamp * 33 + contentStr.charCodeAt(i)) | 0;
                      }
                      readonlyKey = [
                        contentStamp,
                        customPricing?.final_amount,
                        customPricing?.applicant_count,
                        customPricing?.currency,
                        customPricing?.discount_amount,
                        client?.name,
                        client?.email,
                        client?.phone,
                        editing,
                        renderKey,
                        contract?.status,
                        JSON.stringify(clientInputs),
                      ].join('|');
                      if (readonlyViewCacheRef.current.key === readonlyKey && readonlyViewCacheRef.current.node) {
                        // #region agent log
                        if (readonlyCacheHitLogsRef.current < 6) {
                          readonlyCacheHitLogsRef.current += 1;
                          fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',runId:'post-fix',hypothesisId:'H2',location:'ContractPage.tsx:readonly',message:'contract readonly cache hit',data:{ms:Math.round(performance.now()-debugContractRenderStarted)},timestamp:Date.now()})}).catch(()=>{});
                        }
                        // #endregion
                        return readonlyViewCacheRef.current.node;
                      }
                      if (/\{\{text\}\}/.test(contentStr) || /\{\{signature\}\}/.test(contentStr) || contentStr.includes('text-field-placeholder') || contentStr.includes('signature-placeholder')) {
                        contentToRender = preprocessTemplatePlaceholders(contentToRender);
                      }
                    }

                    // Process content to fill placeholders but keep {{text}}, {{date}}, and {{signature}}
                    if (contentToRender && customPricing && client) {
                      const debugFillStarted = performance.now();
                      const processedContent = fillPlaceholdersInTiptapContent(
                        JSON.parse(JSON.stringify(contentToRender)),
                        customPricing,
                        client,
                        contract,
                        editing,
                        { current: 0 }
                      );
                      const debugFillMs = Math.round(performance.now() - debugFillStarted);
                      const debugWalkStarted = performance.now();
                      const rendered = renderTiptapContent(processedContent, '', false, signaturePads, undefined, undefined, !editing, { text: 0, signature: 0 });
                      if (readonlyKey) readonlyViewCacheRef.current = { key: readonlyKey, node: rendered };
                      // #region agent log
                      const debugContractRenderMs = Math.round(performance.now() - debugContractRenderStarted);
                      if (debugContractRenderMs > 40) fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',runId:'post-fix',hypothesisId:'H2',location:'ContractPage.tsx:readonly',message:'contract readonly rebuild',data:{ms:debugContractRenderMs,fillMs:debugFillMs,walkMs:Math.round(performance.now()-debugWalkStarted),chars:JSON.stringify(contentToRender).length},timestamp:Date.now()})}).catch(()=>{});
                      // #endregion
                      return rendered;
                    }
                    const rendered = renderTiptapContent(contentToRender || { type: 'doc', content: [] }, '', false, signaturePads, undefined, undefined, !editing, { text: 0, signature: 0 });
                    if (readonlyKey) readonlyViewCacheRef.current = { key: readonlyKey, node: rendered };
                    // #region agent log
                    const debugContractRenderMs = Math.round(performance.now() - debugContractRenderStarted);
                    if (debugContractRenderMs > 40) fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H2',location:'ContractPage.tsx:readonly',message:'contract readonly rebuild',data:{ms:debugContractRenderMs,chars:(contentToRender ? JSON.stringify(contentToRender).length : 0)},timestamp:Date.now()})}).catch(()=>{});
                    // #endregion
                    return rendered;
                  })()}
                </div>
              )}

            </div>
          </div>

          {/* Mobile Sidebar - Normal layout on mobile */}
          {/* Mobile code removed - use modal component instead */}

        </div>
      </div>

      {/* Contract Details & Pricing Modal */}
      <ContractDetailsAndPricingModal
        isOpen={showDetailsAndPricingModal}
        onClose={() => setShowDetailsAndPricingModal(false)}
        contract={contract}
        customPricing={customPricing}
        setCustomPricing={setCustomPricing}
        template={template}
        status={status}
        currencyType={currencyType}
        setCurrencyType={setCurrencyType}
        subCurrency={subCurrency}
        setSubCurrency={setSubCurrency}
        vatIncluded={vatIncluded}
        setVatIncluded={setVatIncluded}
        handleApplicantCountChange={handleApplicantCountChange}
        handleTierPriceChange={handleTierPriceChange}
        handlePaymentPlanChange={handlePaymentPlanChange}
        handleDeletePaymentRow={handleDeletePaymentRow}
        handleAddPaymentRow={handleAddPaymentRow}
        handleSaveCustomPricing={handleSaveCustomPricing}
        handleDeleteContract={handleDeleteContract}
        isSaving={isSaving}
        discountOptions={discountOptions}
        updateCustomPricing={updateCustomPricing}
      />

      {/* Change Template Modal */}
      {showChangeTemplateModal && (
        <div
          className={`fixed inset-0 bg-black/50 z-50 flex items-start justify-center p-4 pt-8 sm:pt-16 ${showTemplateDropdown ? 'overflow-visible' : ''
            }`}
          onClick={() => {
            setShowChangeTemplateModal(false);
            setTemplateSearchQuery('');
            setTemplateLanguageFilter(null);
          }}
        >
          <div
            className={`bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col transition-all duration-200 ${showTemplateDropdown ? 'max-h-[75vh] overflow-visible' : 'max-h-[70vh] overflow-hidden'
              }`}
            onClick={(e) => e.stopPropagation()}
            style={showTemplateDropdown ? { overflow: 'visible' } : {}}
          >
            <div className="p-6 border-b border-gray-200 flex-shrink-0">
              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-bold text-gray-900">Change Contract Template</h2>
                <button
                  onClick={() => {
                    setShowChangeTemplateModal(false);
                    setTemplateSearchQuery('');
                    setTemplateLanguageFilter(null);
                  }}
                  className="btn btn-ghost btn-sm btn-circle"
                >
                  ✕
                </button>
              </div>
            </div>
            <div className={`p-6 flex-1 min-h-0 ${showTemplateDropdown ? 'overflow-visible' : 'overflow-y-auto'}`}>
              {/* Language Filter */}
              <div className="mb-4">
                <select
                  className="select select-bordered w-full"
                  value={templateLanguageFilter || ''}
                  onChange={(e) => {
                    setTemplateLanguageFilter(e.target.value || null);
                    setShowTemplateDropdown(true);
                  }}
                >
                  <option value="">All Languages</option>
                  {availableLanguages.map(lang => (
                    <option key={lang.id} value={String(lang.id)}>
                      {lang.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative mb-4">
                <input
                  type="text"
                  placeholder="Search templates..."
                  className="input input-bordered w-full"
                  value={
                    contract?.template_id && !templateSearchQuery
                      ? availableTemplates.find(t => t.id === contract.template_id)?.name || ''
                      : templateSearchQuery
                  }
                  onChange={(e) => {
                    setTemplateSearchQuery(e.target.value);
                    setShowTemplateDropdown(true);
                  }}
                  onFocus={() => setShowTemplateDropdown(true)}
                  onBlur={() => setTimeout(() => setShowTemplateDropdown(false), 200)}
                />
                {showTemplateDropdown && availableTemplates
                  .filter(t => {
                    // Filter by search query
                    const matchesSearch = !templateSearchQuery.trim() || t.name.toLowerCase().includes(templateSearchQuery.toLowerCase());
                    // Filter by language
                    const matchesLanguage = !templateLanguageFilter || String(t.language_id) === templateLanguageFilter;
                    return matchesSearch && matchesLanguage;
                  })
                  .length > 0 && (
                    <div className="absolute z-50 w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg overflow-y-auto" style={{ maxHeight: '400px', top: '100%' }}>
                      {availableTemplates
                        .filter(t => {
                          // Filter by search query
                          const matchesSearch = !templateSearchQuery.trim() || t.name.toLowerCase().includes(templateSearchQuery.toLowerCase());
                          // Filter by language
                          const matchesLanguage = !templateLanguageFilter || String(t.language_id) === templateLanguageFilter;
                          return matchesSearch && matchesLanguage;
                        })
                        .map(t => {
                          // Check if this template is the currently selected one
                          // For new templates: check template_id
                          // For legacy templates: check custom_pricing.legacy_template_id
                          const isLegacyTemplate = !isNaN(Number(t.id)) || t.id.toString().startsWith('legacy_');
                          const isSelected = isLegacyTemplate
                            ? contract?.custom_pricing?.legacy_template_id === t.id.toString().replace('legacy_', '')
                            : contract?.template_id === t.id;

                          return (
                            <div
                              key={t.id}
                              className={`px-4 py-2 cursor-pointer hover:bg-gray-100 ${isSelected ? 'bg-blue-50' : ''
                                }`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleTemplateChange(t.id);
                              }}
                            >
                              {t.name}
                            </div>
                          );
                        })}
                    </div>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Call Contact Selection Modal */}
      {improvingContract ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 backdrop-blur-sm print-hide"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-contract-cooking-title"
          aria-busy="true"
        >
          <div className="relative mx-4 flex w-full max-w-sm flex-col items-center overflow-hidden rounded-3xl border border-gray-200 bg-white px-8 py-10 text-center shadow-2xl">
            <div className="ai-cooking-loader relative mb-6 flex items-center justify-center">
              <div className="ai-cooking-ring-outer" aria-hidden="true" />
              <div className="ai-cooking-ring-inner" aria-hidden="true" />
              <div className="ai-cooking-glow" aria-hidden="true" />
              <SparklesIcon className="ai-cooking-sparkle relative z-10 h-9 w-9 text-violet-600 drop-shadow-sm" />
            </div>

            <p id="ai-contract-cooking-title" className="bg-gradient-to-r from-fuchsia-600 via-violet-600 to-indigo-600 bg-clip-text text-lg font-bold text-transparent">
              AI is cooking
            </p>
            <p className="mt-2 whitespace-pre-wrap text-sm text-gray-600">
              {aiThinkingText?.trim() || 'Improving your contract with meeting summaries…'}
            </p>
          </div>
        </div>
      ) : null}

      {selectionPinOffer && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-auto fixed z-[80]"
              style={{ top: selectionPinOffer.top, left: selectionPinOffer.left }}
            >
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-white px-3 py-1.5 text-xs font-semibold text-violet-800 shadow-lg transition hover:bg-violet-50"
                onMouseDown={(event) => {
                  // Keep the editor selection until we pin it.
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={() => {
                  pinEditorSelectionForChat(selectionPinOffer);
                }}
                title="Highlight this section for AI chat"
              >
                <SparklesIcon className="h-4 w-4 text-violet-600" />
                Highlight for AI
              </button>
            </div>,
            document.body,
          )
        : null}

      {policyHighlightAnchor && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-auto fixed z-[80] flex items-center gap-1 rounded-full border border-orange-200 bg-white p-1 shadow-lg"
              style={{ top: policyHighlightAnchor.top, left: policyHighlightAnchor.left }}
              role="toolbar"
              aria-label={
                contractHighlightMode === 'ai-change'
                  ? 'Clear AI change highlights'
                  : contractHighlightMode === 'selection'
                    ? 'Clear section highlight'
                    : 'Policy highlight actions'
              }
            >
              {contractHighlightMode === 'policy' &&
              policyHighlightAnchor.policyId &&
              feePolicyProof?.items.find((row) => row.id === policyHighlightAnchor.policyId)?.present !== true ? (
                <button
                  type="button"
                  className={`contract-policy-fix-btn contract-policy-fix-btn--compact${
                    aiChatLoading || improvingContract ? ' contract-policy-fix-btn--busy' : ''
                  }`}
                  disabled={aiChatLoading || improvingContract || feePolicyChecking}
                  onClick={() => {
                    void fixSingleFeePolicy(policyHighlightAnchor.policyId as string);
                  }}
                  title="Ask AI to fix this policy in the contract"
                  aria-busy={aiChatLoading || improvingContract}
                >
                  <span className="contract-policy-fix-btn__icon" aria-hidden>
                    {aiChatLoading || improvingContract ? (
                      <span className="contract-policy-fix-spinner" />
                    ) : (
                      <SparklesIcon className="h-5 w-5" />
                    )}
                  </span>
                  <span className="contract-policy-fix-btn__label">
                    {aiChatLoading || improvingContract ? 'Fixing' : 'Fix'}
                    {aiChatLoading || improvingContract ? (
                      <span className="contract-policy-fix-dots" aria-hidden>
                        <i /><i /><i />
                      </span>
                    ) : null}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost h-8 min-h-8 w-8 rounded-full border-0 p-0 text-gray-600 hover:bg-gray-100"
                onClick={() => clearContractHighlights()}
                title="Clear highlight"
                aria-label="Clear highlight"
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            </div>,
            document.body,
          )
        : null}

      <ContractAiReviewPanel
        isOpen={aiReviewOpen}
        onClose={() => {
          // Keep jump highlights until X or another policy click.
          setShowAiReviewPanel(false);
          setAiRemarksInput('');
        }}
        initialSummary={aiReviewNotes}
        messages={aiReviewChatMessages}
        remarks={aiRemarksInput}
        onRemarksChange={setAiRemarksInput}
        onApplyRemarks={() => void handleApplyAiRemarks()}
        isApplying={aiChatLoading || improvingContract}
        thinkingText={aiThinkingText}
        leadId={client?.id != null ? String(client.id) : null}
        leadNumber={client ? renderLeadNumber() : leadNumber || null}
        isLegacy={
          Boolean(
            client &&
              (client.lead_type === 'legacy' ||
                String(client.id || '').startsWith('legacy_') ||
                String(leadNumber || '').startsWith('legacy_')),
          )
        }
        linkInsertTarget="contract"
        onQuickAction={(prompt) => void handleApplyAiRemarks(prompt)}
        selectionScopeText={chatScopeSelection?.text || null}
        onClearSelectionScope={() => clearContractHighlights()}
        onSummary={
          status === 'draft' && contract && client
            ? () => void handleImproveContractWithAi()
            : undefined
        }
        summaryBusy={improvingContract || aiChatLoading}
        headerExtra={
          isNonClientContractMode ? null : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-gray-500">
                  {feePolicyChecking || feePolicyShareChecking
                    ? 'Checking policies…'
                    : feePolicyError
                      ? 'Policy check failed — will retry as you edit'
                      : feePolicyProof
                        ? 'Policies auto-checked'
                        : 'Policies check when the contract is ready'}
                </p>
                <button
                  type="button"
                  className={`contract-policy-fix-btn${
                    aiChatLoading || improvingContract ? ' contract-policy-fix-btn--busy' : ''
                  }`}
                  disabled={feePolicyChecking || feePolicyShareChecking || aiChatLoading || improvingContract}
                  onClick={() => {
                    void autoFixFeePolicies();
                  }}
                  title="Check policies and insert or expand anything missing"
                  aria-busy={aiChatLoading || improvingContract}
                >
                  <span className="contract-policy-fix-btn__icon" aria-hidden>
                    {aiChatLoading || improvingContract ? (
                      <span className="contract-policy-fix-spinner" />
                    ) : (
                      <SparklesIcon className="h-5 w-5" />
                    )}
                  </span>
                  <span className="contract-policy-fix-btn__label">
                    {aiChatLoading || improvingContract ? 'Fixing' : 'Auto fix'}
                    {aiChatLoading || improvingContract ? (
                      <span className="contract-policy-fix-dots" aria-hidden>
                        <i /><i /><i />
                      </span>
                    ) : null}
                  </span>
                </button>
              </div>
              <ul className="space-y-1">
                {feePolicies.map((principle) => {
                  const item = feePolicyProof?.items.find((row) => row.id === principle.id);
                  const quality = isContractQualityPolicy(principle);
                  const score = typeof item?.score === 'number' ? item.score : null;
                  const present = item?.present === true;
                  const partial = item?.partial === true;
                  const missing = item?.present === false && !partial;
                  const active = activePolicyHighlightId === principle.id;
                  const clickable = Boolean(displayContractExcerpt(item?.excerpt || ''));
                  const statusLabel =
                    feePolicyChecking && !feePolicyProof
                      ? ' — checking…'
                      : quality && score != null
                        ? ` — ${score}/100`
                        : present
                          ? ' — in the contract'
                          : partial
                            ? ' — not fully covered'
                            : missing
                              ? ' — missing'
                              : feePolicyChecking
                                ? ' — checking…'
                                : ' — waiting for check';
                  const statusColor =
                    quality && score != null
                      ? score >= 85
                        ? 'text-emerald-700/80'
                        : score >= 40
                          ? 'text-orange-600'
                          : 'text-red-600/80'
                      : present
                        ? 'text-emerald-700/80'
                        : partial
                          ? 'text-orange-600'
                          : missing
                            ? 'text-red-600/80'
                            : 'text-gray-500';
                  return (
                    <li key={principle.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-xs leading-snug text-gray-700 transition ${
                          active
                            ? 'bg-orange-50 ring-1 ring-orange-200'
                            : clickable
                              ? 'hover:bg-orange-50/70'
                              : 'hover:bg-gray-50'
                        }`}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (active) {
                            clearContractHighlights();
                            return;
                          }
                          focusPolicyInContract(principle.id);
                        }}
                        title={
                          quality && score != null
                            ? `Language score ${score}/100`
                            : clickable
                              ? 'Show this policy in the contract'
                              : missing
                                ? 'Missing — use + to add it'
                                : 'Waiting for the background policy check'
                        }
                      >
                        <span className="shrink-0" aria-hidden>
                          {present ? (
                            <CheckCircleIcon className="h-5 w-5 text-emerald-600" />
                          ) : partial ? (
                            <ExclamationTriangleIcon className="h-5 w-5 text-orange-500" />
                          ) : missing ? (
                            <XCircleIcon className="h-5 w-5 text-red-600" />
                          ) : (
                            <span className="inline-flex h-5 w-5 items-center justify-center text-lg font-bold leading-none text-gray-400">
                              ·
                            </span>
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className={`font-semibold ${clickable ? 'underline decoration-gray-300 underline-offset-2' : ''}`}>
                            {principle.title}
                          </span>
                          <span className={statusColor}>
                            {statusLabel}
                          </span>
                        </span>
                      </button>
                      {missing || partial ? (
                        <button
                          type="button"
                          className="contract-policy-add-btn"
                          disabled={aiChatLoading || improvingContract || feePolicyChecking}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            void fixSingleFeePolicy(principle.id);
                          }}
                          title={
                            quality
                              ? 'Improve language and grammar'
                              : missing
                                ? 'Add this policy to the contract'
                                : 'Expand this policy in the contract'
                          }
                          aria-label={
                            quality
                              ? `Improve ${principle.title}`
                              : missing
                                ? `Add ${principle.title}`
                                : `Fix ${principle.title}`
                          }
                        >
                          <PlusIcon className="h-5 w-5" />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        }
      />

      {feePolicyModalOpen && typeof document !== 'undefined'
        ? createPortal(
            <div className="modal modal-open z-[400] !grid !place-items-center" role="dialog" aria-modal="true" aria-labelledby="fee-policy-title">
              <button
                type="button"
                className="modal-backdrop"
                aria-label="Close"
                onClick={dismissFeePolicyModal}
              />
              <div className="modal-box my-auto flex max-h-[min(85vh,40rem)] w-full max-w-md flex-col overflow-hidden !p-0">
                {feePolicyShareChecking ? (
                  <div
                    className="flex flex-col items-center justify-center gap-6 px-6 py-14"
                    aria-busy="true"
                    aria-live="polite"
                  >
                    <div className="relative flex h-28 w-28 items-center justify-center">
                      <span className="absolute inset-0 animate-ping rounded-full bg-primary opacity-30" aria-hidden />
                      <span
                        className="absolute inset-2 animate-spin rounded-full border-[3px] border-transparent border-r-primary/40 border-t-primary"
                        aria-hidden
                      />
                      <span
                        className="absolute inset-5 animate-spin rounded-full border-2 border-transparent border-b-primary/70 [animation-direction:reverse] [animation-duration:1.1s]"
                        aria-hidden
                      />
                      <DocumentTextIcon className="relative h-9 w-9 text-primary" aria-hidden />
                    </div>
                    <div className="space-y-1.5 text-center">
                      <h3 id="fee-policy-title" className="text-xl font-semibold tracking-tight text-base-content">
                        Checking contract
                      </h3>
                      <p className="text-sm text-base-content/55">Reading the fee agreement…</p>
                    </div>
                    <button type="button" className="btn btn-outline rounded-full" onClick={continueWithoutAi}>
                      Continue without AI
                    </button>
                  </div>
                ) : (
                  <>
                    <img
                      src="/fee-agreement-check.jpg"
                      alt=""
                      className="h-36 w-full shrink-0 object-cover object-center"
                    />
                    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                      {feePolicyError ? (
                        <>
                          <h3 id="fee-policy-title" className="text-lg font-semibold text-gray-900">
                            Check didn't finish
                          </h3>
                          <p className="mt-1 text-sm text-gray-500">
                            You can retry later, or continue and share without the AI check.
                          </p>
                        </>
                      ) : feePolicyProof?.ok ? (
                        <>
                          <h3 id="fee-policy-title" className="text-lg font-semibold text-gray-900">
                            Ready to share
                          </h3>
                          <p className="mt-1 text-sm text-gray-500">
                            {feePolicyProof.items.length === 0
                              ? 'No active policies to check.'
                              : `All ${feePolicyProof.items.length} policies are in the contract.`}
                          </p>
                        </>
                      ) : (
                        <>
                          <h3 id="fee-policy-title" className="text-lg font-semibold text-gray-900">
                            AI recommendations
                          </h3>
                          <p className="mt-1 text-sm text-gray-500">
                            Suggested updates before sharing. You can add them, or continue without applying them.
                          </p>
                          <ul className="mt-4 space-y-2">
                            {(feePolicyProof?.items || [])
                              .filter((item) => (feePolicyProof?.ok ? item.present : !item.present))
                              .map((item) => (
                                <li
                                  key={item.id}
                                  className="flex items-start gap-2.5 rounded-xl bg-[#f6f4f1] px-3 py-2.5"
                                >
                                  <span className="mt-0.5 shrink-0" aria-hidden>
                                    {item.present ? (
                                      <CheckCircleIcon className="h-5 w-5 text-emerald-600" />
                                    ) : item.partial ? (
                                      <ExclamationTriangleIcon className="h-5 w-5 text-orange-500" />
                                    ) : (
                                      <XCircleIcon className="h-5 w-5 text-red-600" />
                                    )}
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block text-sm font-medium text-gray-900">{item.title}</span>
                                    <span
                                      className={`mt-0.5 block text-xs font-medium ${
                                        item.present
                                          ? 'text-emerald-700'
                                          : item.partial
                                            ? 'text-orange-600'
                                            : 'text-red-600'
                                      }`}
                                    >
                                      {item.present
                                        ? 'In the contract'
                                        : item.partial
                                          ? 'Not fully covered'
                                          : 'Missing'}
                                    </span>
                                    {item.partial ? (
                                      <>
                                        {item.note ? (
                                          <span className="mt-0.5 block text-xs leading-snug text-gray-600">{displayContractExcerpt(item.note)}</span>
                                        ) : null}
                                        {displayContractExcerpt(item.excerpt) ? (
                                          <span className="mt-1.5 block border-l-2 border-orange-300 pl-2 text-xs leading-snug text-gray-500">
                                            {displayContractExcerpt(item.excerpt)}
                                          </span>
                                        ) : null}
                                      </>
                                    ) : (
                                      <span className="mt-0.5 block text-xs leading-snug text-gray-500">
                                        {feePolicies.find((principle) => principle.id === item.id)?.line}
                                      </span>
                                    )}
                                  </span>
                                </li>
                              ))}
                          </ul>
                        </>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center justify-end gap-2 border-t border-gray-100 bg-white px-6 py-4">
                        <button type="button" className="btn btn-ghost" onClick={dismissFeePolicyModal}>
                          Close
                        </button>
                        {!feePolicyProof?.ok ? (
                          <button type="button" className="btn btn-outline rounded-full" onClick={continueWithoutAi}>
                            Continue without AI
                          </button>
                        ) : null}
                        {!feePolicyError && !feePolicyProof?.ok ? (
                          <button
                            type="button"
                            className="btn !rounded-full border-0 bg-[#3b28c7] px-5 text-white hover:bg-[#3224b0]"
                            disabled={aiChatLoading || improvingContract}
                            onClick={() => {
                              const missing = (feePolicyProof?.items || []).filter((item) => !item.present);
                              setFeePolicyModalOpen(false);
                              setEditing(true);
                              setShowAiReviewPanel(true);
                              void handleApplyAiRemarks(
                                feeAgreementInsertPrompt(missing),
                                'Add the missing fee-agreement clauses.',
                              );
                            }}
                          >
                            <PlusIcon className="h-6 w-6" />
                            Add
                          </button>
                        ) : null}
                      </div>
                  </>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}

      {showCallContactModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between p-6 border-b border-gray-200">
              <div className="flex items-center gap-3">
                <PhoneIcon className="w-6 h-6 text-blue-600" />
                <h2 className="text-lg font-semibold text-gray-900">Select Contact to Call</h2>
              </div>
              <button
                onClick={() => setShowCallContactModal(false)}
                className="btn btn-ghost btn-sm btn-circle"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 flex-1 overflow-y-auto">
              {loadingContacts ? (
                <div className="flex items-center justify-center py-8">
                  <div className="loading loading-spinner loading-md"></div>
                </div>
              ) : availableContacts.length === 0 ? (
                <p className="text-center text-gray-500 py-8">No contacts with phone numbers found</p>
              ) : (
                <div className="space-y-2">
                  {availableContacts.map((contact) => {
                    const phoneNumber = contact.phone || contact.mobile || '';
                    if (!phoneNumber) return null;
                    return (
                      <button
                        key={contact.id}
                        onClick={() => {
                          setCallPhoneNumber(phoneNumber);
                          setCallContactName(contact.name || client?.name || '');
                          setShowCallContactModal(false);
                          setIsCallModalOpen(true);
                        }}
                        className="w-full text-left p-4 rounded-lg border border-gray-200 hover:bg-gray-50 transition-colors"
                      >
                        <div className="font-medium text-gray-900">{contact.name || 'Unnamed Contact'}</div>
                        <div className="text-sm text-gray-600 mt-1">{phoneNumber}</div>
                        {contact.email && (
                          <div className="text-xs text-gray-500 mt-1">{contact.email}</div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Email Contact Selection Modal */}
      {showEmailContactModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between p-6 border-b border-gray-200">
              <div className="flex items-center gap-3">
                <EnvelopeIcon className="w-6 h-6 text-blue-600" />
                <h2 className="text-lg font-semibold text-gray-900">Select Contact to Email</h2>
              </div>
              <button
                onClick={() => setShowEmailContactModal(false)}
                className="btn btn-ghost btn-sm btn-circle"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 flex-1 overflow-y-auto">
              {loadingContacts ? (
                <div className="flex items-center justify-center py-8">
                  <div className="loading loading-spinner loading-md"></div>
                </div>
              ) : availableContacts.length === 0 ? (
                <p className="text-center text-gray-500 py-8">No contacts with email addresses found</p>
              ) : (
                <div className="space-y-2">
                  {availableContacts.map((contact) => {
                    const email = contact.email || '';
                    if (!email) return null;
                    return (
                      <button
                        key={contact.id}
                        onClick={() => {
                          window.location.href = `mailto:${email}`;
                          setShowEmailContactModal(false);
                        }}
                        className="w-full text-left p-4 rounded-lg border border-gray-200 hover:bg-gray-50 transition-colors"
                      >
                        <div className="font-medium text-gray-900">{contact.name || 'Unnamed Contact'}</div>
                        <div className="text-sm text-gray-600 mt-1">{email}</div>
                        {(contact.phone || contact.mobile) && (
                          <div className="text-xs text-gray-500 mt-1">{contact.phone || contact.mobile}</div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Call Options Modal */}
      {contract?.id ? (
        <DisplayOnKioskModal
          open={showKioskModal}
          onClose={() => setShowKioskModal(false)}
          resource={{ resourceType: 'digital_contract', resourceId: String(contract.id) }}
          title="Display contract on kiosk"
        />
      ) : null}
      <ContractSendDrawer
        open={showSendDrawer}
        onClose={() => setShowSendDrawer(false)}
        contacts={availableContacts}
        loadingContacts={loadingContacts}
        sending={sendingContract}
        onSend={(opts) => void handleContractTemplateSend(opts)}
      />
      <CallOptionsModal
        isOpen={isCallModalOpen}
        onClose={() => setIsCallModalOpen(false)}
        phoneNumber={callPhoneNumber}
        leadName={callContactName}
      />

      {/* Print-specific CSS */}
      <style>{`
        @keyframes ai-cook-spin {
          to { transform: rotate(360deg); }
        }
        @keyframes ai-cook-spin-rev {
          to { transform: rotate(-360deg); }
        }
        @keyframes ai-cook-pulse {
          0%, 100% { transform: scale(0.92); opacity: 0.45; }
          50% { transform: scale(1.05); opacity: 0.9; }
        }
        @keyframes ai-cook-sparkle {
          0%, 100% { transform: scale(1) rotate(0deg); }
          50% { transform: scale(1.12) rotate(10deg); }
        }
        .ai-cooking-loader {
          width: 5.75rem;
          height: 5.75rem;
        }
        .ai-cooking-ring-outer {
          position: absolute;
          inset: 0;
          border-radius: 9999px;
          background: conic-gradient(from 0deg, #e879f9, #a855f7, #6366f1, #38bdf8, #e879f9);
          -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4px));
          mask: radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4px));
          animation: ai-cook-spin 1.15s linear infinite;
        }
        .ai-cooking-ring-inner {
          position: absolute;
          inset: 12px;
          border-radius: 9999px;
          border: 2px solid transparent;
          border-top-color: #c4b5fd;
          border-right-color: #67e8f9;
          border-bottom-color: #f0abfc;
          animation: ai-cook-spin-rev 0.85s linear infinite;
        }
        .ai-cooking-glow {
          position: absolute;
          inset: 20px;
          border-radius: 9999px;
          background: radial-gradient(circle, rgba(167,139,250,0.45) 0%, rgba(56,189,248,0.2) 55%, transparent 72%);
          animation: ai-cook-pulse 2.1s ease-in-out infinite;
        }
        .contract-policy-fix-btn {
          position: relative;
          overflow: hidden;
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          height: 2rem;
          min-height: 2rem;
          padding: 0 0.85rem 0 0.55rem;
          border: 0;
          border-radius: 9999px;
          background: linear-gradient(135deg, #7c3aed 0%, #4f46e5 55%, #4338ca 100%);
          color: #fff;
          font-size: 0.75rem;
          font-weight: 650;
          letter-spacing: 0.01em;
          box-shadow:
            0 1px 0 rgba(255, 255, 255, 0.22) inset,
            0 8px 18px -10px rgba(79, 70, 229, 0.85);
          transition: transform 0.15s ease, box-shadow 0.15s ease, filter 0.15s ease;
          white-space: nowrap;
        }
        .contract-policy-fix-btn:hover:not(:disabled) {
          filter: brightness(1.06);
          box-shadow:
            0 1px 0 rgba(255, 255, 255, 0.28) inset,
            0 10px 22px -10px rgba(79, 70, 229, 0.95);
          transform: translateY(-1px);
        }
        .contract-policy-fix-btn:active:not(:disabled) {
          transform: translateY(0);
          filter: brightness(0.98);
        }
        .contract-policy-fix-btn:disabled:not(.contract-policy-fix-btn--busy) {
          opacity: 0.55;
          cursor: not-allowed;
          box-shadow: none;
        }
        .contract-policy-fix-btn--busy {
          cursor: wait;
          opacity: 1;
          background: linear-gradient(120deg, #8b5cf6, #6366f1, #22d3ee, #8b5cf6);
          background-size: 220% 220%;
          animation: contract-policy-fix-shimmer 1.6s ease-in-out infinite;
          box-shadow:
            0 1px 0 rgba(255, 255, 255, 0.28) inset,
            0 0 0 1px rgba(255, 255, 255, 0.12),
            0 10px 24px -10px rgba(99, 102, 241, 0.95);
        }
        .contract-policy-fix-btn--busy::after {
          content: '';
          position: absolute;
          inset: 0;
          background: linear-gradient(
            105deg,
            transparent 30%,
            rgba(255, 255, 255, 0.28) 48%,
            transparent 66%
          );
          transform: translateX(-120%);
          animation: contract-policy-fix-sheen 1.35s ease-in-out infinite;
          pointer-events: none;
        }
        .contract-policy-fix-btn--compact {
          height: 1.85rem;
          min-height: 1.85rem;
          padding-right: 0.7rem;
          font-size: 0.7rem;
        }
        .contract-policy-fix-btn--icon {
          width: 2rem;
          padding: 0;
          justify-content: center;
          gap: 0;
        }
        .contract-policy-fix-btn__icon {
          position: relative;
          z-index: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: auto;
          height: auto;
          background: transparent;
          box-shadow: none;
          border-radius: 0;
        }
        .contract-policy-fix-btn__label {
          position: relative;
          z-index: 1;
          display: inline-flex;
          align-items: center;
          gap: 0.05rem;
        }
        .contract-policy-fix-spinner {
          width: 1.05rem;
          height: 1.05rem;
          border-radius: 9999px;
          border: 2px solid rgba(255, 255, 255, 0.28);
          border-top-color: #fff;
          border-right-color: #c4b5fd;
          animation: contract-policy-fix-spin 0.7s linear infinite;
        }
        .contract-policy-fix-dots {
          display: inline-flex;
          align-items: flex-end;
          gap: 0.12rem;
          margin-left: 0.12rem;
          height: 0.7rem;
        }
        .contract-policy-fix-dots i {
          display: block;
          width: 0.18rem;
          height: 0.18rem;
          border-radius: 9999px;
          background: rgba(255, 255, 255, 0.95);
          animation: contract-policy-fix-dot 1s ease-in-out infinite;
        }
        .contract-policy-fix-dots i:nth-child(2) { animation-delay: 0.15s; }
        .contract-policy-fix-dots i:nth-child(3) { animation-delay: 0.3s; }
        @keyframes contract-policy-fix-spin {
          to { transform: rotate(360deg); }
        }
        @keyframes contract-policy-fix-dot {
          0%, 80%, 100% { opacity: 0.35; transform: translateY(0); }
          40% { opacity: 1; transform: translateY(-2px); }
        }
        @keyframes contract-policy-fix-shimmer {
          0% { background-position: 0% 50%; }
          50% { background-position: 100% 50%; }
          100% { background-position: 0% 50%; }
        }
        @keyframes contract-policy-fix-sheen {
          0% { transform: translateX(-120%); }
          55%, 100% { transform: translateX(120%); }
        }
        .contract-policy-add-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 1.85rem;
          height: 1.85rem;
          min-height: 1.85rem;
          flex-shrink: 0;
          padding: 0;
          border: 0;
          border-radius: 9999px;
          background: transparent;
          color: #111827;
          box-shadow: none;
          transition: color 0.15s ease, background-color 0.15s ease, transform 0.15s ease;
        }
        .contract-policy-add-btn:hover:not(:disabled) {
          color: #000;
          background: rgba(17, 24, 39, 0.1);
          transform: scale(1.06);
        }
        .contract-policy-add-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
        .ai-cooking-sparkle {
          animation: ai-cook-sparkle 1.7s ease-in-out infinite;
        }

        /* PDF generation mode - convert all colors to supported formats */
        .pdf-generation-mode,
        .pdf-generation-mode * {
          background-image: none !important;
        }
        .pdf-generation-mode [class*="gradient"] {
          background: #ffffff !important;
          background-color: #ffffff !important;
          background-image: none !important;
        }
        
        @media print {
          @page {
            size: A4;
            margin: 2cm;
          }
          
          /* Reset body styles */
          body,
          html {
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            height: auto !important;
          }

          .contract-studio {
            background: #fff !important;
          }
          
          /* Hide non-content elements */
          .print-hide,
          header,
          button,
          [class*="sidebar"],
          [class*="Sidebar"],
          nav {
            display: none !important;
            visibility: hidden !important;
          }
          
          /* Hide everything except the contract print area */
          body > * {
            visibility: hidden !important;
          }
          
          /* Show only the contract content wrapper and its contents */
          .print-content-wrapper,
          .print-content-wrapper *,
          #contract-print-area,
          #contract-print-area * {
            visibility: visible !important;
          }
          
          /* Position contract content at top of page for print */
          .print-content-wrapper {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          
          /* Format contract content for multi-page printing */
          #contract-print-area {
            position: relative !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            page-break-inside: auto !important;
            overflow: visible !important;
            height: auto !important;
          }
          
          #contract-print-area * {
            background-image: none !important;
          }
          
          #contract-print-area [class*="gradient"] {
            background: #ffffff !important;
            background-color: #ffffff !important;
            background-image: none !important;
          }
          
          /* Page break handling for better multi-page layout */
          #contract-print-area p {
            orphans: 3;
            widows: 3;
            page-break-inside: avoid;
          }
          
          #contract-print-area h1,
          #contract-print-area h2,
          #contract-print-area h3,
          #contract-print-area h4,
          #contract-print-area h5,
          #contract-print-area h6 {
            page-break-after: avoid;
            page-break-inside: avoid;
          }
          
          #contract-print-area img {
            page-break-inside: avoid;
            max-width: 100% !important;
          }
        }
      `}</style>

      {/* Remove default arrows from all number inputs */}
      <style>{`
        input[type=number].no-arrows::-webkit-inner-spin-button, 
        input[type=number].no-arrows::-webkit-outer-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input[type=number].no-arrows {
          -moz-appearance: textfield;
        }
        
        /* Page canvas + paper */
        .contract-studio {
          background-color: #f3f4f6;
        }
        .contract-word-ribbon {
          background: #f3f2f1;
          border: 1px solid #e1dfdd;
          border-radius: 9999px;
          box-shadow: 0 4px 16px rgba(28, 25, 23, 0.06);
        }
        .contract-word-ribbon-sep {
          display: inline-block;
          width: 1px;
          height: 22px;
          margin: 0 0.4rem;
          background: #c8c6c4;
          flex-shrink: 0;
        }
        .contract-word-ribbon-select {
          height: 2rem;
          border: 1px solid #8a8886;
          border-radius: 2px;
          background: #fff;
          color: #323130;
          font-size: 13px;
          padding: 0 0.4rem;
          outline: none;
        }
        .contract-word-ribbon-select:focus {
          border-color: #2b88d8;
        }
        .contract-format-rail {
          border-radius: 1.25rem;
          background: rgba(247, 244, 238, 0.88);
          border: 1px solid rgba(28, 25, 23, 0.08);
          box-shadow:
            0 8px 24px rgba(28, 25, 23, 0.08),
            0 1px 0 rgba(255, 255, 255, 0.7) inset;
          backdrop-filter: blur(12px);
        }
        .contract-command-bar {
          display: flex;
          align-items: center;
          flex-wrap: nowrap;
          gap: 0.25rem;
          padding: 0.5rem 0.55rem;
          border-radius: 9999px;
          background: rgba(255, 252, 247, 0.94);
          border: 1px solid rgba(28, 25, 23, 0.08);
          box-shadow:
            0 8px 28px rgba(28, 25, 23, 0.1),
            0 1px 0 rgba(255, 255, 255, 0.8) inset;
          backdrop-filter: blur(12px);
        }
        .contract-command-bar-scroll {
          max-width: calc(100vw - 1.5rem);
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
          scrollbar-width: none;
        }
        .contract-command-bar-scroll::-webkit-scrollbar {
          display: none;
        }
        .contract-a4-page {
          width: min(50rem, calc(100% - 1.5rem));
          min-height: 297mm;
          max-width: 100%;
          box-sizing: border-box;
          background: #fff;
          border: 1px solid rgba(28, 25, 23, 0.08);
          border-radius: 0;
          box-shadow:
            0 1px 1px rgba(28, 25, 23, 0.04),
            0 10px 20px rgba(28, 25, 23, 0.06),
            0 28px 56px rgba(28, 25, 23, 0.12);
          padding: 1.5rem 1.75rem;
        }

        /* TipTap Editor Styling - Edit Mode */
        .ProseMirror {
          min-height: 100% !important;
          padding: 1.5rem;
          outline: none;
          width: 100%;
          max-width: 100%;
          min-width: 0;
          white-space: pre-wrap;
          overflow-wrap: break-word;
          word-wrap: break-word;
        }
        /* Card (#contract-print-area) already has padding — avoid double inset */
        #contract-print-area .ProseMirror {
          padding: 0 !important;
        }
        #contract-print-area .ProseMirror p,
        #contract-print-area .ProseMirror h1,
        #contract-print-area .ProseMirror h2,
        #contract-print-area .ProseMirror h3,
        #contract-print-area .ProseMirror h4,
        #contract-print-area .ProseMirror h5,
        #contract-print-area .ProseMirror h6,
        #contract-print-area .ProseMirror li {
          white-space: pre-wrap;
          overflow-wrap: break-word;
          word-wrap: break-word;
          max-width: 100%;
        }
        #contract-print-area .ProseMirror.contract-page-prosemirror,
        #contract-print-area .ProseMirror.contract-page-prosemirror p,
        #contract-print-area .ProseMirror.contract-page-prosemirror h1,
        #contract-print-area .ProseMirror.contract-page-prosemirror h2,
        #contract-print-area .ProseMirror.contract-page-prosemirror h3,
        #contract-print-area .ProseMirror.contract-page-prosemirror h4,
        #contract-print-area .ProseMirror.contract-page-prosemirror h5,
        #contract-print-area .ProseMirror.contract-page-prosemirror h6,
        #contract-print-area .ProseMirror.contract-page-prosemirror li {
          white-space: normal;
        }
        /* Policy / AI jump highlights (non-destructive decorations) */
        .ProseMirror .rmq-jump-highlight {
          border-radius: 0.25rem;
          box-decoration-break: clone;
          -webkit-box-decoration-break: clone;
          padding: 0.05em 0.12em;
        }
        .ProseMirror .rmq-jump-highlight-policy {
          background-color: #fdba74 !important;
        }
        .ProseMirror .rmq-jump-highlight-added {
          background-color: #bbf7d0 !important;
        }
        .ProseMirror .rmq-jump-highlight-changed {
          background-color: #fde68a !important;
        }
        .ProseMirror .rmq-jump-highlight-selection {
          background-color: #ddd6fe !important;
          box-shadow: inset 0 0 0 1px rgba(109, 40, 217, 0.25);
        }
        .ProseMirror mark[data-color],
        .ProseMirror mark {
          background-color: #fdba74 !important;
          border-radius: 0.25rem;
          box-decoration-break: clone;
          -webkit-box-decoration-break: clone;
          padding: 0.05em 0.12em;
        }
        
        /* RTL support for Hebrew/Arabic text */
        .ProseMirror p[dir="rtl"],
        .ProseMirror h1[dir="rtl"],
        .ProseMirror h2[dir="rtl"],
        .ProseMirror h3[dir="rtl"],
        .ProseMirror h4[dir="rtl"],
        .ProseMirror h5[dir="rtl"],
        .ProseMirror h6[dir="rtl"],
        .ProseMirror li[dir="rtl"],
        .ProseMirror blockquote[dir="rtl"],
        .ProseMirror div[dir="rtl"] {
          text-align: right !important;
          direction: rtl !important;
          unicode-bidi: isolate !important;
        }
        
        .ProseMirror p[dir="ltr"],
        .ProseMirror h1[dir="ltr"],
        .ProseMirror h2[dir="ltr"],
        .ProseMirror h3[dir="ltr"],
        .ProseMirror h4[dir="ltr"],
        .ProseMirror h5[dir="ltr"],
        .ProseMirror h6[dir="ltr"],
        .ProseMirror li[dir="ltr"],
        .ProseMirror blockquote[dir="ltr"],
        .ProseMirror div[dir="ltr"] {
          text-align: left !important;
          direction: ltr !important;
          unicode-bidi: isolate !important;
        }
        
        /* Keep list indent identical in edit (dir="auto") and read (dir="ltr"/"rtl"). */
        .ProseMirror ul,
        .ProseMirror ol {
          margin: 0;
          padding-left: 0;
          padding-right: 0;
        }

        .ProseMirror ul[dir="rtl"],
        .ProseMirror ol[dir="rtl"] {
          padding-right: 0;
          padding-left: 0;
          text-align: right;
          direction: rtl;
        }
        
        .ProseMirror ul[dir="ltr"],
        .ProseMirror ol[dir="ltr"] {
          padding-left: 0;
          padding-right: 0;
          text-align: left;
          direction: ltr;
        }

        .ProseMirror ul[dir="auto"],
        .ProseMirror ol[dir="auto"] {
          padding-left: 0;
          padding-right: 0;
        }

        .ProseMirror li > p,
        .ProseMirror.contract-page-prosemirror li > p {
          margin-top: 0 !important;
          margin-bottom: 0 !important;
        }

        .ProseMirror.contract-page-prosemirror p:empty,
        .ProseMirror.contract-page-prosemirror li > p:empty,
        .ProseMirror.contract-page-prosemirror p:has(> br:only-child),
        .ProseMirror.contract-page-prosemirror li > p:has(> br:only-child) {
          min-height: 1.75em;
        }
        
        /* Auto-detect direction for Hebrew/Arabic */
        .ProseMirror p,
        .ProseMirror h1,
        .ProseMirror h2,
        .ProseMirror h3,
        .ProseMirror h4,
        .ProseMirror h5,
        .ProseMirror h6 {
          unicode-bidi: plaintext;
        }
        
        /* Ensure read-only mode has identical styling to edit mode */
        .ProseMirror.contract-page-prosemirror {
          padding: 0 !important;
          margin: 0 !important;
          min-height: 0 !important;
        }
        
        .ProseMirror.contract-page-prosemirror p {
          margin-bottom: 0.75rem !important;
          margin-top: 0 !important;
        }
        
        .ProseMirror.contract-page-prosemirror > p:last-child {
          margin-bottom: 0 !important;
        }
        
        /* Style {{text}} and {{signature}} placeholders like legal form blanks */
        .ProseMirror.contract-page-prosemirror .text-field-placeholder {
          display: inline-block;
          min-width: 140px;
          height: auto;
          border: none;
          border-bottom: 1px solid #a8a29e;
          border-radius: 0;
          background-color: transparent;
          padding: 2px 4px 1px;
          margin: 0 4px;
          font-size: 14px;
          color: #78716c;
          font-style: italic;
        }
        
        .ProseMirror.contract-page-prosemirror .signature-placeholder {
          display: inline-block;
          min-width: 200px;
          height: 72px;
          border: none;
          border-bottom: 1px solid #a8a29e;
          border-radius: 0;
          background-color: transparent;
          margin: 0 4px;
          position: relative;
        }
        
        .ProseMirror.contract-page-prosemirror .signature-placeholder::after {
          content: "Sign here";
          position: absolute;
          bottom: 8px;
          left: 0;
          right: 0;
          text-align: center;
          transform: none;
          top: auto;
          color: #a8a29e;
          font-size: 11px;
          font-style: italic;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
      `}</style>

      {(contract?.created_at || (status === 'draft' && contract && client)) && (
        <>
        {/* Mobile: one scrollable bottom bar */}
        <div className="pointer-events-none fixed bottom-0 left-0 right-0 z-[60] flex justify-center px-3 print-hide pb-safe md:hidden">
          <div className="contract-command-bar contract-command-bar-scroll pointer-events-auto">
            {!showDetailsAndPricingModal && (
              <>
                {!editing && status === 'draft' && (
                  <ContractBarTip label="Edit">
                    <button
                      type="button"
                      className={CONTRACT_BAR_ICON_BTN}
                      onClick={() => {
                        setEditing(true);
                        setTimeout(() => {
                          if (editor) editor.commands.focus();
                        }, 100);
                      }}
                      aria-label="Edit"
                    >
                      <PencilIcon className="h-5 w-5" />
                    </button>
                  </ContractBarTip>
                )}
                {editing && (
                  <>
                    <ContractBarTip label="Save">
                      <button type="button" className={CONTRACT_BAR_SAVE_BTN} onClick={handleSaveEdit} aria-label="Save">
                        <CheckIcon className="h-5 w-5" />
                      </button>
                    </ContractBarTip>
                    <ContractBarTip label="Cancel">
                      <button
                        type="button"
                        className={CONTRACT_BAR_CANCEL_BTN}
                        onClick={() => void handleDiscardEdit()}
                        aria-label="Cancel"
                      >
                        <XMarkIcon className="h-5 w-5" />
                      </button>
                    </ContractBarTip>
                  </>
                )}
                {status === 'draft' && (
                  <ContractBarTip label="Change template">
                    <button
                      type="button"
                      className={CONTRACT_BAR_ICON_BTN}
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowChangeTemplateModal(true);
                      }}
                      aria-label="Change template"
                    >
                      <ArrowPathIcon className="h-5 w-5" />
                    </button>
                  </ContractBarTip>
                )}
                <ContractBarTip label="Share">
                  <button
                    type="button"
                    className={CONTRACT_BAR_ICON_BTN}
                    onClick={handleMobileShare}
                    aria-label="Share"
                  >
                    <ShareIcon className="h-5 w-5" />
                  </button>
                </ContractBarTip>
                {contract?.id ? (
                  <ContractBarTip label="Share on screen">
                    <button
                      type="button"
                      className={CONTRACT_BAR_ICON_BTN}
                      onClick={openKioskAfterFeeCheck}
                      aria-label="Share on screen"
                    >
                      <ComputerDesktopIcon className="h-5 w-5" />
                    </button>
                  </ContractBarTip>
                ) : null}
                {/* <ContractBarTip label="Send">
                  <button
                    type="button"
                    className={CONTRACT_BAR_ICON_BTN}
                    onClick={() => void openSendDrawer()}
                    aria-label="Send"
                  >
                    <PaperAirplaneIcon className="h-5 w-5" />
                  </button>
                </ContractBarTip> */}
                <ContractBarTip label="Delete">
                  <button
                    type="button"
                    className={CONTRACT_BAR_DELETE_BTN}
                    onClick={handleDeleteContract}
                    aria-label="Delete"
                  >
                    <TrashIcon className="h-5 w-5" />
                  </button>
                </ContractBarTip>
              </>
            )}
            {status === 'draft' && contract && client && !aiReviewOpen ? (
              <>
                <button
                  type="button"
                  className={CONTRACT_BAR_AI_PRIMARY}
                  onClick={() => void handleImproveContractWithAi()}
                  disabled={improvingContract || aiChatLoading}
                  title="Improve contract with AI using meeting summaries"
                  aria-label="AI Summary"
                >
                  <SparklesIcon className="h-6 w-6 shrink-0" />
                  <span className="text-sm font-semibold tracking-wide">Summary</span>
                </button>
                <button
                  type="button"
                  className={CONTRACT_BAR_AI_SECONDARY}
                  onClick={() => void handleOpenAiReviewPanel()}
                  disabled={improvingContract || aiChatLoading}
                  title="Open AI contract review"
                  aria-label="AI Review"
                >
                  <ChatBubbleLeftRightIcon className="h-6 w-6 shrink-0" />
                  <span className="text-sm font-semibold tracking-wide">Review</span>
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* Desktop: edit box on the left */}
        {!showDetailsAndPricingModal && (
          <div className="pointer-events-none fixed bottom-0 left-0 z-[60] hidden justify-start px-4 print-hide pb-safe sm:px-6 md:flex">
            <div className="contract-command-bar pointer-events-auto">
              {!editing && status === 'draft' && (
                <ContractBarTip label="Edit">
                  <button
                    type="button"
                    className={CONTRACT_BAR_ICON_BTN}
                    onClick={() => {
                      setEditing(true);
                      setTimeout(() => {
                        if (editor) editor.commands.focus();
                      }, 100);
                    }}
                    aria-label="Edit"
                  >
                    <PencilIcon className="h-5 w-5" />
                  </button>
                </ContractBarTip>
              )}
              {editing && (
                <>
                  <ContractBarTip label="Save">
                    <button type="button" className={CONTRACT_BAR_SAVE_BTN} onClick={handleSaveEdit} aria-label="Save">
                      <CheckIcon className="h-5 w-5" />
                    </button>
                  </ContractBarTip>
                  <ContractBarTip label="Cancel">
                    <button
                      type="button"
                      className={CONTRACT_BAR_CANCEL_BTN}
                      onClick={() => void handleDiscardEdit()}
                      aria-label="Cancel"
                    >
                      <XMarkIcon className="h-5 w-5" />
                    </button>
                  </ContractBarTip>
                </>
              )}
              {status === 'draft' && (
                <ContractBarTip label="Change template">
                  <button
                    type="button"
                    className={CONTRACT_BAR_ICON_BTN}
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowChangeTemplateModal(true);
                    }}
                    aria-label="Change template"
                  >
                    <ArrowPathIcon className="h-5 w-5" />
                  </button>
                </ContractBarTip>
              )}
              <ContractBarTip label="Share">
                <button
                  type="button"
                  className={CONTRACT_BAR_ICON_BTN}
                  onClick={handleShareContractLink}
                  aria-label="Share"
                >
                  <ShareIcon className="h-5 w-5" />
                </button>
              </ContractBarTip>
              {contract?.id ? (
                <ContractBarTip label="Share on screen">
                  <button
                    type="button"
                    className={CONTRACT_BAR_ICON_BTN}
                    onClick={openKioskAfterFeeCheck}
                    aria-label="Share on screen"
                  >
                    <ComputerDesktopIcon className="h-5 w-5" />
                  </button>
                </ContractBarTip>
              ) : null}
              {/* <ContractBarTip label="Send">
                <button
                  type="button"
                  className={CONTRACT_BAR_ICON_BTN}
                  onClick={() => void openSendDrawer()}
                  aria-label="Send"
                >
                  <PaperAirplaneIcon className="h-5 w-5" />
                </button>
              </ContractBarTip> */}
              <ContractBarTip label="Delete">
                <button
                  type="button"
                  className={CONTRACT_BAR_DELETE_BTN}
                  onClick={handleDeleteContract}
                  aria-label="Delete"
                >
                  <TrashIcon className="h-5 w-5" />
                </button>
              </ContractBarTip>
            </div>
          </div>
        )}

        {/* Desktop: reopen the AI chat when it is closed */}
        {!aiReviewOpen && status === 'draft' && contract && client ? (
          <div className="pointer-events-none fixed bottom-0 right-0 z-[60] hidden justify-end px-4 print-hide pb-safe sm:px-6 md:flex">
            <div className="contract-command-bar pointer-events-auto">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className={CONTRACT_BAR_AI_PRIMARY}
                  onClick={() => void handleImproveContractWithAi()}
                  disabled={improvingContract || aiChatLoading}
                  title="Improve contract with AI using meeting summaries"
                  aria-label="AI Summary — improve contract with meeting summaries"
                >
                  <SparklesIcon className="h-6 w-6 shrink-0" />
                  <span className="text-sm font-semibold tracking-wide">Summary</span>
                </button>
                <button
                  type="button"
                  className={CONTRACT_BAR_AI_SECONDARY}
                  onClick={() => void handleOpenAiReviewPanel()}
                  disabled={improvingContract || aiChatLoading}
                  title="Open AI contract review chat to request changes"
                  aria-label="AI Review — open chat to request contract changes"
                >
                  <ChatBubbleLeftRightIcon className="h-6 w-6 shrink-0" />
                  <span className="text-sm font-semibold tracking-wide">Review</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
        </>
      )}
    </div>
  );
};

export default ContractPage; 