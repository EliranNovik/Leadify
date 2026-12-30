# Backend Deployment Guide for Render

## Prerequisites

- Render account (free tier available)
- Your Supabase project URL and keys
- Environment variables ready

## Step 1: Prepare Your Repository

1. Make sure your backend code is in a Git repository
2. Ensure `package.json` has the correct start script: `"start": "node server.js"`
3. Verify all dependencies are in `package.json`

## Step 2: Deploy to Render

### Option A: Using Render Dashboard (Recommended)

1. **Go to Render Dashboard**

   - Visit [render.com](https://render.com)
   - Sign up/Login

2. **Create New Web Service**

   - Click "New +" → "Web Service"
   - Connect your GitHub/GitLab repository
   - Select your repository

3. **Configure the Service**

   - **Name**: `leadify-backend` (or your preferred name)
   - **Environment**: `Node`
   - **Region**: Choose closest to your users
   - **Branch**: `main` (or your default branch)
   - **Root Directory**: `backend` (if your backend is in a subfolder)
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`

4. **Set Environment Variables**

   - Click "Environment" tab
   - Add these variables:
     ```
     NODE_ENV=production
     PORT=3001
     SUPABASE_URL=your_supabase_url
     SUPABASE_ANON_KEY=your_supabase_anon_key
     SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
     JWT_SECRET=your_jwt_secret
     ONECOM_API_KEY=Lufbp2hYHpLrwMCZ
     ONECOM_TENANT=decker
     ```

5. **Deploy**
   - Click "Create Web Service"
   - Wait for build to complete (usually 2-5 minutes)

### Option B: Using render.yaml (Advanced)

1. **Push your code with render.yaml**
2. **Connect repository to Render**
3. **Render will automatically detect and deploy**

## Step 3: Update Frontend Configuration

After deployment, update your frontend to use the new backend URL:

```typescript
// In your frontend code, update API calls to use:
const BACKEND_URL = "https://your-app-name.onrender.com";
```

## Step 4: Test Your Deployment

1. **Health Check**: Visit `https://your-app-name.onrender.com/health`
2. **Test API Endpoints**: Try your main API routes
3. **Check Logs**: In Render dashboard, check the logs for any errors

## Environment Variables Reference

| Variable                    | Description                      | Required |
| --------------------------- | -------------------------------- | -------- |
| `NODE_ENV`                  | Environment (production)         | Yes      |
| `PORT`                      | Server port (3001)               | Yes      |
| `SUPABASE_URL`              | Your Supabase project URL        | Yes      |
| `SUPABASE_ANON_KEY`         | Supabase anonymous key           | Yes      |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key        | Yes      |
| `SUPABASE_JWT_SECRET`       | Project JWT secret (Dashboard → API) so the desktop drive can mint user-scoped tokens. Falls back to Auth Admin if unset. | No (needed for Mountain Duck) |
| `DESKTOP_DRIVE_PUBLIC_URL`  | Public WebDAV origin for Mountain Duck bookmarks and the setup sheet (`https://leadify-crm-backend.onrender.com`). Localhost is never written into staff downloads. | No |
| `JWT_SECRET`                | Secret for JWT tokens            | Yes      |
| `ONECOM_API_KEY`            | 1com API key for call recordings | Yes      |
| `ONECOM_TENANT`             | 1com tenant name                 | Yes      |
| `TEAMS_CLIENT_ID`           | Microsoft Teams client ID        | No       |
| `TEAMS_CLIENT_SECRET`       | Microsoft Teams client secret    | No       |
| `TEAMS_TENANT_ID`           | Microsoft Teams tenant ID        | No       |
| `WHATSAPP_API_KEY`          | WhatsApp Business API key        | No       |
| `WHATSAPP_PHONE_NUMBER_ID`  | WhatsApp phone number ID         | No       |

## Troubleshooting

### Common Issues:

1. **Build Fails**: Check if all dependencies are in `package.json`
2. **Environment Variables**: Ensure all required variables are set
3. **CORS Issues**: Your backend is configured to allow all origins
4. **Port Issues**: Render automatically sets PORT, don't override it

### Check Logs:

- Go to your service in Render dashboard
- Click "Logs" tab
- Look for error messages

## Cost

- **Free Tier**: 750 hours/month (enough for 24/7 usage)
- **Paid Plans**: Start at $7/month for more resources

## Next Steps

1. Set up custom domain (optional)
2. Configure SSL (automatic with Render)
3. Set up monitoring and alerts
4. Configure auto-scaling (paid plans)
