# Smart Spend Assistant

Smart expense tracker: the user types something like “spent 250 on lunch with Rahul,” and AI turns it into category, amount, and split entries. Receipt photo scanning uses Gemini’s image input. This project shows structured JSON output from an LLM.

## Requirements

- Node.js 22.12 or newer, and npm
- A [Supabase](https://supabase.com) project
- A [Gemini API key](https://aistudio.google.com/apikey) (for expense parsing and receipt scanning)

## Setup with your own Supabase

### 1. Run the migrations

With the Supabase CLI (recommended):

```sh
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

Or without the CLI: open **SQL Editor** in the Supabase dashboard and run each file in `supabase/migrations/` once, in filename order.

Use a new, empty project. The migrations are not meant to be run twice.

### 2. Disable email confirmation

In the dashboard go to **Authentication → Sign In / Providers → Email** and turn off **Confirm email**. New users are then signed in as soon as they sign up.

### 3. Add the Google provider

1. In [Google Cloud Console](https://console.cloud.google.com/), open **Google Auth Platform → Clients** and create an OAuth client of type **Web application**.
2. Under **Authorized JavaScript origins** add `http://localhost:8080` (and your production URL later).
3. Under **Authorized redirect URIs** add `https://<your-project-ref>.supabase.co/auth/v1/callback`. The exact value is shown on the Supabase Google provider page.
4. In Supabase go to **Authentication → Sign In / Providers → Google**, enable it, and paste the Client ID and Client Secret.
5. In **Authentication → URL Configuration** set **Site URL** to `http://localhost:8080` and add `http://localhost:8080` to **Redirect URLs**. Add your production URL here too when you deploy.

### 4. Set `.env`

Copy `.env.example` to `.env` (if you don't have one) and fill it in:

| Variable | Where to find it |
| --- | --- |
| `VITE_SUPABASE_URL` | Your project URL, `https://<your-project-ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | **Project Settings → API Keys** (`sb_publishable_...`) |
| `GEMINI_API_KEY` | Google AI Studio |
| `GEMINI_MODEL` | Optional model override |

The app does not need the Supabase secret or service role key. `.env` is git-ignored.

### 5. Run

```sh
npm install
npm run dev
```

Open http://localhost:8080.

## Production

```sh
npm run build
npm start
```

This builds a Node server. `VITE_*` values are built into the app, so set them before `npm run build`. Set `GEMINI_API_KEY` in the server's environment.
