# Getting real Taiwan-accent audio (step by step)

## Why bother?

Right now the app asks each phone to read words out loud with its own
built-in voice. That's like asking every student to bring their own
teacher: some phones have a good Taiwan voice, some have a Mainland voice,
and some have none at all.

Instead, we ask Microsoft's very good Taiwan voice (曉臻, "HsiaoChen") to
read every word **once**, save each one as a small sound file, and put
those files inside the app. After that, every student hears the same
voice, even offline, and Microsoft is never asked again.

Book 1 is about 500 characters of speech, and both ways below are free.

## The easy way: edge-tts (no account), used for the current audio

The Book 1 audio in `public/audio/` was made this way. To make audio for new
words or a new book:

1. Install the tools once: `pip install edge-tts praat-parselmouth lameenc`
2. In the `app` folder, run: `npm run audio:edge`

It only creates files that don't exist yet, so new words are added and
existing ones (including teacher recordings) are left alone.
`npm run audio:edge -- --force` re-makes everything, and
`npm run audio:edge -- --voice zh-TW-YunJheNeural` uses the male voice.

**Third tones:** the voice says third tone as a short low fall. For teaching,
a third tone at the end of a word (好, 你好, 蘋果) is automatically reshaped
into the full "down, then up" tone and held a little longer. A third tone in
the middle of a word (老師, 美國) stays low, as people say it.
`npm run audio:edge -- --no-dip` keeps the voice's own version, and
`npm run audio:edge -- --third-tone` re-makes every word ending in a third
tone (this overwrites those files, including any teacher recordings).

> **Good to know:** edge-tts borrows the voices behind Microsoft Edge's
> "Read aloud" button. That isn't an official service, so it could stop
> working one day. The files it already made keep working forever. If it
> breaks, use the Azure way below, or teacher recordings.

The rest of this guide is the official way, with a free Azure account.

## What you need (Azure way)

- About 20 minutes
- A Microsoft account (Outlook/Hotmail works)
- A credit or debit card. Microsoft uses it to check you're a real person.
  You won't be charged on the free tier.

## Step 1: Make an Azure account

1. Go to <https://azure.microsoft.com/free> and click **Try Azure for free**
   (or **Start free**).
2. Sign in with your Microsoft account.
3. Fill in your details, your phone number (they text you a code) and your
   card.
4. When it says you're done, you'll land on the **Azure portal**
   (<https://portal.azure.com>). Think of the portal as the control panel
   for everything you have in Azure.

> **The 30-day rule:** a new free account runs for 30 days. After that,
> Microsoft asks you to "upgrade to pay-as-you-go" to keep using it.
> Generating the audio takes one evening, so do it within the first
> 30 days and you never have to upgrade. The sound files are yours to keep
> forever. (If you do upgrade later, the **Free F0** speech tier you'll pick
> below still costs nothing. When it hits its monthly limit it simply stops
> working until next month; it never charges you.)

## Step 2: Create a "Speech" resource (this is where the key comes from)

A "resource" is just one thing you've switched on in Azure. We want one
speech thing.

1. In the portal, click **+ Create a resource** (top left, or on the home
   page).
2. In the search box type **Speech** and choose **Speech** (it may be shown
   as "Speech service" or under "Azure AI services"). Click **Create**.
3. Fill in the form:

   | Box | What to put |
   |---|---|
   | **Subscription** | The one already selected (e.g. "Azure subscription 1") |
   | **Resource group** | Click **Create new**, type `tctrainer` and click OK. It's just a folder to keep things tidy. |
   | **Region** | **East Asia** (close to Taiwan). Any region works; remember which one you picked. |
   | **Name** | Anything unique, e.g. `tctrainer-speech-yourname` |
   | **Pricing tier** | **Free F0** (important!) |

4. Click **Review + create**, then **Create**. Wait about a minute until it
   says **Your deployment is complete**.
5. Click **Go to resource**.

If the screens look different from this, Microsoft has moved things around
again. Search the portal for "Speech" and look for the same boxes.

## Step 3: Copy the key

1. On the left menu of your new Speech resource, open **Keys and Endpoint**
   (under "Resource Management").
2. You'll see **KEY 1**, **KEY 2** and **Location/Region**.
3. Copy **KEY 1** (the little copy icon next to it).

> **The key is like a password.** Anyone who has it can use your speech
> service. Don't post it in a chat, an email, or on GitHub. The steps below
> keep it in a private file that never leaves your computer.

## Step 4: Give the key to the app

1. In the `app` folder there's a file called `.env.local.example`. Make a
   copy of it named **`.env.local`** (same folder).
2. Open `.env.local` in a text editor (Notepad is fine) and fill it in:

   ```
   AZURE_SPEECH_KEY=paste-key-1-here
   AZURE_SPEECH_REGION=eastasia
   ```

   The region must match where you created the resource, written in lower
   case without spaces: East Asia → `eastasia`, East US → `eastus`,
   West Europe → `westeurope`, and so on. "Location/Region" on the keys page
   shows the exact spelling.
3. Save the file. It's already listed in `.gitignore`, so it will never be
   uploaded to GitHub.

## Step 5: Make the audio

In a terminal in the `app` folder, run:

```
npm run audio
```

You'll see each word scroll past (`b1-1-1 您`, `b1-1-2 好`, …). It takes
about a minute. When it finishes you'll have about 220 small `.mp3` files in
`app/public/audio/`.

(Or `npm run audio:edge` for the no-account way.) Then run `npm run dev`, open the app and tap ▶ next to a few words. They'll
all be the same clear Taiwan voice now.

### If something goes wrong

| Message | What it means |
|---|---|
| `No Azure key found` | `.env.local` is missing, misnamed, or not in the `app` folder. |
| `401` | The key or region is wrong. Copy KEY 1 again and check the region. |
| `429` | You're going too fast for the free tier. Wait a minute and run `npm run audio` again; it continues where it stopped. |

## Step 6: Listen for tricky words

Some characters have more than one pronunciation, and a voice reading a
single character on its own can guess wrong. The app already handles the
known ones in Book 1 (和 hàn, 還 hái, 都 dōu, 教 jiāo, 行 xíng, 只 zhǐ,
累 lèi, 喂 wéi) by saying a same-sounding character instead. The screen
still shows the real word. That list is in `src/data/speech-overrides.json`.

If you hear another word read wrongly:

1. Find its ID in `src/data/book1.json` (e.g. `b1-6-10`).
2. Add a line to `speech-overrides.json` with a character that sounds right.
3. Delete that word's `.mp3` from `public/audio/` and run
   `npm run audio:edge` (or `npm run audio`) again. Only the missing files
   are re-made.

## Even better: your teacher's voice

Any file in `public/audio/` can be replaced with a real recording. Name it
after the word's ID (e.g. `b1-3-23.mp3`) and `npm run audio` will leave it
alone. A phone voice-memo app that saves `.m4a` can be converted to `.mp3`
with any free converter.

## Other voices

To try a different Taiwan voice, add a line to `.env.local`:

```
AZURE_SPEECH_VOICE=zh-TW-YunJheNeural
```

(`zh-TW-HsiaoChenNeural` and `zh-TW-HsiaoYuNeural` are female voices and
`zh-TW-YunJheNeural` is male.) Then run `npm run audio -- --force` to
re-make every file.
