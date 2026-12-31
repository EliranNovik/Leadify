# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Core Development
- `npm run dev` - Start development server with Vite
- `npm run build` - Build production bundle
- `npm run preview` - Preview production build locally

### Database Operations
- `npm run insert-test-data` - Insert test data into Supabase database using the script
- `supabase functions deploy chat` - Deploy AI chat edge function with vision support
- Execute SQL files in `sql/` directory for database schema changes

## Architecture Overview

### Tech Stack
- **Frontend**: React 18 + TypeScript + Vite
- **UI Framework**: DaisyUI + Tailwind CSS
- **Database**: Supabase (PostgreSQL)
- **Authentication**: Microsoft MSAL (Azure AD)
- **Calendar Integration**: Microsoft Graph API
- **AI Features**: OpenAI GPT-4o (with vision support via Supabase Edge Functions)

### Application Structure

This is a **CRM system for citizenship/immigration services** with the following key architectural patterns:

#### Data Flow Architecture
- **Database Layer**: Supabase with RLS policies and custom RPC functions
- **API Layer**: Supabase Edge Functions for AI operations and external integrations
- **State Management**: React state with prop drilling (no global state library)
- **Routing**: React Router with protected routes and layout components

#### Core Domain Models

**Lead Management Pipeline**:
```
Created → Scheduler Assigned → Meeting Scheduled → Communication Started → 
Offer Sent → Client Signed → Payment Processing → Case Completion
```

**Key Database Tables**:
- `leads` - Central client/case data with 40+ fields including stages, roles, proposals
- `meetings` - Meeting scheduling and tracking
- `users` - System users with role-based permissions
- `payment_plans` - Financial tracking and proforma generation

#### Authentication & Authorization
- **MSAL Integration**: Uses Azure AD for SSO with extensive Microsoft Graph permissions
- **Required Scopes**: Calendars, Mail, Files, OnlineMeetings, User profile
- **Role System**: Admin, Expert, Scheduler, Handler roles with different UI access

### Component Architecture

#### Layout Pattern
- **Layout.tsx**: Main shell with sidebar (fixed left, 32px padding)
- **Sidebar.tsx**: Fixed navigation with role-based menu items
- **Header.tsx**: Top bar with user info and notifications

#### Tab-Based Detail Views
- **Clients.tsx**: Main client management with tab system
- **Client Tabs**: Modular tab components in `client-tabs/` directory
  - InfoTab, RolesTab, ContactInfoTab, MarketingTab, ExpertTab, MeetingTab, etc.
  - Each tab receives `ClientTabProps` interface with client data and update callbacks

#### Specialized Pages
- **Dashboard.tsx**: Main overview with metrics and recent activity
- **ReportsPage.tsx**: Advanced reporting with conversion funnels and meeting analytics
- **ExpertPage.tsx**: Expert-specific workflow and case management
- **CaseManagerPage.tsx**: German/Austrian citizenship case management with family trees

### AI Integration Architecture

#### AI Chat System (`AIChatWindow.tsx`)
- **Vision Support**: Handles image uploads with base64 conversion for GPT-4o
- **Function Calling**: Integrated tools for CRM operations:
  - `create_lead` - Create new leads
  - `create_meeting` - Schedule meetings
  - `query_executor` - Dynamic database queries

#### AI Stats Engine
- **Dynamic Querying**: Natural language → structured queries via `query_executor`
- **Security**: Whitelist-based table/column access, SQL injection protection
- **Supported Operations**: count, avg, sum, min, max, distinct, select with filters

### Database Integration Patterns

#### Supabase Client Setup
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- Type-safe database operations with generated TypeScript interfaces
- RLS policies for row-level security

#### Query Patterns
- **Search**: `searchLeads()` function with fuzzy matching on multiple fields
- **Real-time**: Supabase subscriptions for live data updates
- **Aggregation**: Custom RPC functions for complex reporting queries

### Microsoft Graph Integration

#### Calendar Integration
- **Meeting Creation**: Teams meetings with automatic calendar entries
- **Calendar Views**: Display Outlook calendar in application
- **Email Integration**: Send automated emails via Graph API

#### File Management
- **OneDrive Integration**: Document storage and sharing
- **Folder Creation**: Automatic client folder organization

### Environment Configuration

#### Required Environment Variables
```bash
# Supabase
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=

# Microsoft MSAL
VITE_MSAL_CLIENT_ID=
VITE_MSAL_TENANT_ID=

# Supabase Edge Functions
OPENAI_API_KEY= (set in Supabase dashboard)

# Bad leads / QLeads / HQLeads → Google Sheet (`google-sheets-bad-leads-sync`, `google-sheets-qleads-sync`, `google-sheets-hqleads-sync`)
# GOOGLE_SERVICE_ACCOUNT_EMAIL=…@….iam.gserviceaccount.com
# GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----\n
# Optional: GOOGLE_SHEET_BAD_LEADS_SPREADSHEET_ID, GOOGLE_SHEET_BAD_LEADS_TAB (default conversion-import-template)
# Optional: GOOGLE_SHEET_QLEADS_SPREADSHEET_ID (default 1k4ctvw6…), GOOGLE_SHEET_QLEADS_TAB
# Optional: GOOGLE_SHEET_HQLEADS_SPREADSHEET_ID (default 1CpFG7lW…), GOOGLE_SHEET_HQLEADS_TAB
# Optional: GOOGLE_SHEET_SALESLEADS_SPREADSHEET_ID (default 1LvGPy1h…), GOOGLE_SHEET_SALESLEADS_TAB
# Optional cron: BAD_LEADS_SYNC_CRON_SECRET / QLEADS_SYNC_CRON_SECRET / HQLEADS_SYNC_CRON_SECRET / SALESLEADS_SYNC_CRON_SECRET + POST header x-cron-secret

# Bank of Israel daily FX rates (boi_exchange_rates table + boi-exchange-rates-sync edge function; separate from currency_rates)
# BOI_BASE_CURRENCIES=USD,EUR,GBP,CHF,CAD,AUD
# BOI_RATES_SYNC_CRON_SECRET=… + POST header x-cron-secret (6:00 Asia/Jerusalem via Dashboard cron or backend scheduler)
# ENABLE_BOI_RATES_SCHEDULER=true  BOI_RATES_SYNC_HOUR_JERUSALEM=6

# Case deadline reminders to the assigned handler (RMQ + Header bell; 08:00–10:59 Asia/Jerusalem)
# ENABLE_CASE_DEADLINE_REMINDER_SCHEDULER=true
# CASE_DEADLINE_REMINDER_HOUR_JERUSALEM=8
# CASE_DEADLINE_REMINDER_END_HOUR_JERUSALEM=10
# Optional: CASE_DEADLINE_RMQ_SENDER_USER_ID=… (users.id; falls back to USER_ID then first superuser)
# CASE_DEADLINE_REMINDER_CRON_SECRET=… + POST /api/case-deadline-reminders/run header x-cron-secret

# Daily handler New / Re-assigned cases digest (10:00 Asia/Jerusalem, misc_emailtemplate 194)
# Sends from the same connected mailbox as payment receipts (PAYMENT_CONFIRMATION_MAILBOX_USER_ID)
# ENABLE_HANDLER_NEW_CASES_DIGEST_SCHEDULER=true
# HANDLER_NEW_CASES_DIGEST_HOUR_JERUSALEM=10
# HANDLER_NEW_CASES_DIGEST_END_HOUR_JERUSALEM=11
# HANDLER_NEW_CASES_TEMPLATE_ID=194
# HANDLER_NEW_CASES_DIGEST_CRON_SECRET=… + POST /api/handler-new-cases-digest/run header x-cron-secret

# PEX / partner webhook meeting confirmations (employee 177)
# true (default) = CRM still sends email + WhatsApp templates after PEX books a meeting
# false = skip CRM outbound so PEX can deliver those messages (inbox still works)
# ENABLE_PEX_CRM_OUTBOUND_NOTIFICATIONS=true

# PEX staff-reply webhook (WhatsApp first; emails use the same payload later)
# After CRM saves a staff reply on a PEX thread, POST the new row id instead of sending via Meta.
# Safe to call before PEX flips their send switch; they also poll the tables every 2 minutes.
# PEX_CRM_CHAT_WEBHOOK_URL=https://pexagent-production.up.railway.app/webhooks/crm-chat
# PEX_CRM_CHAT_WEBHOOK_SECRET=…  (shared separately; if unset we still save the row)
```

### Development Patterns

#### TypeScript Patterns
- **Interface Definitions**: `src/types/client.ts` for shared types
- **Database Types**: `src/lib/supabase.ts` with Lead and Meeting interfaces
- **Component Props**: Consistent prop interfaces across tab components

#### Styling Patterns
- **DaisyUI**: Component-based styling with utility classes
- **Responsive Design**: Mobile-first with `md:` breakpoints
- **Color System**: Consistent use of DaisyUI semantic colors

#### Error Handling
- **Toast Notifications**: `react-hot-toast` for user feedback
- **Database Errors**: Proper error boundaries and user messaging
- **Authentication**: MSAL error handling with redirects

### Key Business Logic

#### Stage Management
- **Stage Progression**: Automated stage transitions based on user actions
- **User Attribution**: Track which user performed stage changes for reporting
- **Business Rules**: Specific workflows for different citizenship types

#### Financial Tracking
- **Proforma Generation**: PDF generation with jsPDF
- **Payment Plans**: Multi-stage payment tracking with VAT calculations
- **Currency Support**: Multi-currency proposal and balance tracking

#### Reporting System
- **Conversion Funnels**: Track lead progression through stages
- **User Performance**: Attribution of meetings and stage changes to specific users
- **Date-based Analytics**: Flexible date range filtering for all reports