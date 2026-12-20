# ULTRON

A personal AI assistant. Chat by Groq, voice by Fish Audio, installable on your phone.

## How it fits together

- `public/` is the app you see (screen, buttons, animations).
- `server.js` is a small middleman. The app talks only to it, and it holds your secret keys.
- `.env` is the private file where your keys go. Never share it.

## Step 1: Get your keys (before anything else)

1. Groq: go to console.groq.com, delete the old key you pasted into chat, and create a new one.
2. Fish Audio: in your account, open the API settings and create a key.

## Step 2: Run it on your computer (to test)

1. Install Node.js (the "LTS" version) from nodejs.org.
2. Unzip this folder. In it, copy `.env.example` and name the copy `.env`.
3. Open `.env` in any text editor and paste your two keys after `GROQ_API_KEY=` and `FISH_API_KEY=`.
4. Open a terminal in the folder and run: `npm start`
5. Visit http://localhost:3000 in Chrome.

Settings (top right) shows whether chat and voice are connected.

## Step 3: Put it on your phone

Phones need a secure (https) web address for the microphone and the "Install app" feature, so the app must be hosted online. Free options: Render, Railway, or Fly.io.

1. Upload this folder to a private GitHub repository (the `.gitignore` already keeps `.env` out).
2. On your host, create a new "Web Service" from that repository. Build command: none. Start command: `npm start`.
3. In the host's Environment settings, add the same names as in `.env`: `GROQ_API_KEY`, `FISH_API_KEY`, `FISH_VOICE_ID`, and `ACCESS_CODE` (pick a password).
4. Open the address the host gives you on your phone, then enter the access code in Settings.
5. Install it: on iPhone use Safari, Share, Add to Home Screen. On Android use Chrome menu, Install app.

Always set `ACCESS_CODE` when hosting online. Without it, anyone with the address could spend your Groq and Fish Audio credits.

## Notes

- Voice input uses your browser's built-in speech recognition. It works in Chrome (Android) and Safari (iPhone), not in every browser.
- Fish Audio's request format (`/v1/tts`, `reference_id`, model `s1`) comes from my knowledge of their API, not from docs you gave me. If voice fails with an error mentioning the model or voice, check Fish Audio's current API docs and adjust `FISH_MODEL` in `.env`, or tell me what they say.
- Settings has New conversation (saves the current one to history) and Clear history (deletes everything).
