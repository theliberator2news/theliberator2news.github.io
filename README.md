# The Liberator · Video Wire

A free website that shows a constantly updating feed of **videos only**: politics, health and everything else. It pulls from YouTube, Reddit, Brighteon and BrightNews.ai picks, and visitors can paste in X (Twitter) videos.

Everything here is free: GitHub hosts the site and runs the updater every 30 minutes. There's nothing to pay for and no server to look after.

**What visitors can do**

- Browse by section (Politics, Health, Everything else) and sort by **Hot**, **Controversial** or **Newest**
- See the names and topics that show up across several channels in the last 24 hours
- Watch videos in a big player and jump between them with the arrow keys or J and K
- **🎲 Random stream** (button at the top, or press **R**): goes live straight into stream mode with a surprise video, taking turns through Politics, Health, Liberty, Conspiracy and Everything else. It leans toward what's hot but never repeats a video in the same session.
  - **⏭ Skip** (or **N** / **→**) gets another random video, and **Prev** (**K**) goes back to one you skipped.
  - In the toolbar, pick which sections to include and a length (Shorts only, Under 5 min, etc.).
  - An optional "Up next: HEALTH" card flashes for a moment before each video.
- **Stream mode** (button in the player, or press **T**): place the video anywhere on screen for reacting live
  - **Layouts:** Full, Left, Right, the four corners and Center (keys **1–8**), or drag the red bar to move the video and the corner to resize it
  - **Background:** black, dark grey, or green, blue or magenta for chroma key in OBS
  - **Title caption:** an optional on-screen title in a news-style lower third (key **C**)
  - **Hidden controls:** they fade away after 2.5 seconds without mouse movement, so they don't show on stream
  - **Remembered:** your layout is saved, and "Always open in stream mode" skips the button
  - **Time bar:** shows how far into the video you are and how much is left (key **B**). YouTube and Reddit videos show exact time and you can click the bar to jump. Other sites show an estimate marked "≈", counted from when the video opened.
  - **✏️ Draw** (key **D**): pen, arrow, circle, box and eraser in six colours and three sizes, for marking up the video live. **Ctrl+Z** undoes, **X** clears everything, and "auto-clear" wipes the drawing when the next video starts. Press **Done** or **D** to stop drawing and click the video again.
  - **Keys:** **F** for full screen, **J/K** for next or previous, **Esc** to leave stream mode
- **Save** videos and add private notes. Saves stay in their own browser, and **Export/Import backup** moves them to another device.
- Filter by length: **Shorts** (YouTube Shorts, TikToks, Reels and short vertical clips, shown as tall phone-style cards), **Under 5 min**, **5–20 min** or **20 min+**. This works within each section, so Politics + Shorts gives you political shorts.
- See each video's length on its thumbnail
- **Paste a link** from X, YouTube, TikTok, Instagram Reels, Rumble, Brighteon, Reddit or Streamable to save it
- **Share publicly** (optional, see step 6): pasted links are checked for a video and for explicit content, then appear for everyone under "Shared by viewers"
- Hide any source they don't want to see
- **📰 News outlets only:** limits every tab, the trending bar and the Random stream to news outlets (Fox, CNN, MS NOW, NBC, ABC, CBS, Newsmax, C-SPAN, PBS, The Hill, AP, Reuters, Sky News, Al Jazeera, DW, NewsNation, Forbes Breaking News, 60 Minutes, VICE News) plus BrightNews picks
- Use the **Explore** tab to open the latest videos for hashtags and topics on TikTok, YouTube Shorts, Instagram Reels, X, Reddit, Rumble and Brighteon. It covers politics, health, conspiracy and cover-ups, awakening and consciousness, viral clips, whatever is trending in the feed right now, and any topic typed into its search box.

---

## Setup (about 15 minutes, once)

You'll need a computer for this, not a phone.

### 1. Make the repository

1. Sign in to GitHub as **theliberator2news**.
2. Click **+** (top right) → **New repository**.
3. Repository name: `theliberator2news.github.io` (exactly this; it gives you the address https://theliberator2news.github.io).
4. Choose **Public**. Free hosting needs it.
5. Click **Create repository**.

### 2. Upload the files

1. On the new repository page, click **uploading an existing file**.
2. Unzip the download. Open the `videofeed` folder and drag **everything inside it** into the GitHub page: `index.html`, `style.css`, `app.js`, `favicon.svg`, `sources.json`, `moderation.json`, `README.md`, and the `scripts` and `data` folders. The loose `update.yml` file is for step 3, so you can leave it out here.
3. Click **Commit changes**.

### 3. Add the automatic updater

The updater lives in a folder whose name starts with a dot (`.github`). Macs hide those folders, so create the file by hand. If a `.github` folder already appears in your repository, step 2 uploaded it and you can skip to step 4.

1. In the repository, click **Add file** → **Create new file**.
2. In the name box, type exactly: `.github/workflows/update.yml`. The slashes create the folders as you type.
3. Open `update.yml` from the unzipped folder in any text editor, copy all of it, and paste it into the big box.
4. Click **Commit changes**.

A red ✗ may appear next to this commit. That's expected, because hosting isn't switched on yet.

### 4. Switch on hosting

1. In the repository, go to **Settings** → **Pages** (left menu).
2. Under **Build and deployment → Source**, choose **GitHub Actions**.

### 5. Run it the first time

1. Click the **Actions** tab. If GitHub asks you to enable workflows, click the green button.
2. Click **Update videos and publish site** on the left, then **Run workflow** → **Run workflow**.
3. Wait 2–4 minutes until it shows a green ✓.
4. Open **https://theliberator2news.github.io**

From now on it updates itself every 30 minutes. GitHub sometimes runs scheduled jobs a bit late, which is normal.

---

## 6. Optional: let visitors share links publicly (Google Form)

Public sharing uses a free Google Form as a mailbox. Visitors don't need an account, and no passwords are stored on your site.

1. Go to **forms.google.com** and create a blank form called something like "Share a video".
2. Add three questions:
   - **Video link**: Short answer, required
   - **Category**: Multiple choice with the options `Politics`, `Health`, `Liberty`, `Conspiracy`, `Homeschool`, `Prep` and `Other`
   - **Note**: Short answer, not required
3. In the form's **Settings**, make sure it does **not** collect email addresses.
4. Open the **Responses** tab → **Link to Sheets** → **Create**. A Google Sheet opens.
5. In that Sheet: **File** → **Share** → **Publish to web**. Choose the responses sheet (usually "Form Responses 1") and **Comma-separated values (.csv)**, then **Publish**. Copy the link it gives you.
6. Back in the form, click the **⋮** menu → **Get pre-filled link**. Type `LINK` in Video link, pick `Politics`, then click **Get link** → **Copy link**. It looks like this:
   `https://docs.google.com/forms/d/e/1FAIpQL.../viewform?usp=pp_url&entry.111111=LINK&entry.222222=Politics`
7. On GitHub, open `sources.json`, click the ✏️ pencil, and fill in the `community` section:

```json
"community": {
  "formUrl": "https://docs.google.com/forms/d/e/1FAIpQL.../viewform",
  "formLinkField": "entry.111111",
  "formCategoryField": "entry.222222",
  "sheetCsvUrl": "https://docs.google.com/spreadsheets/d/e/2PACX-.../pub?output=csv"
}
```

Use the part of the pre-filled link **before** the `?` for `formUrl`, and the two `entry.` numbers. Click **Commit changes**. The site republishes in about 2 minutes, and a **Share publicly** button appears.

**What gets checked automatically**

- X posts must contain a video. Posts X marks as sensitive are rejected.
- Reddit posts marked NSFW are rejected.
- Titles and notes containing words in `moderation.json` → `blockedWords` are rejected.
- Rejections and their reasons are listed at the bottom of the **Sources** tab.

**Removing something**

- To remove a shared video, add its link to `blockedLinks` in `moderation.json`.
- To ban an account from being shared, add its name to `blockedAccounts`.
- To approve every shared link by hand, set `"requireApproval": true`. Shared links then only appear after you add them to `approvedLinks`.

---

## 7. Optional: video lengths for YouTube (free key, recommended)

Video lengths for Reddit, X and Brighteon videos are filled in automatically. YouTube doesn't include lengths in its feed, so the updater tries to read each new video's page. YouTube often blocks that from GitHub's servers, so for reliable YouTube lengths, add a free YouTube key (no credit card needed):

1. Go to **https://console.cloud.google.com** and sign in with a Google account.
2. Create a project (any name).
3. Open **APIs & Services** → **Library**, search for **YouTube Data API v3**, and click **Enable**.
4. Open **APIs & Services** → **Credentials** → **Create credentials** → **API key**. Copy the key.
5. On GitHub: **Settings** → **Secrets and variables** → **Actions** → **New repository secret**. Name it `YOUTUBE_API_KEY` and paste the key.

The free allowance covers this site many times over.

### About Reddit

Reddit has closed free access to its data: it blocks GitHub's servers, blocks browsers from reading it directly, and stopped giving out free API keys in November 2025. The updater instead reads new Reddit posts from **PullPush**, a free community-run archive of Reddit. Two limits come with it:

- Vote counts in the archive are captured right after posting, so the site leaves them out, and Reddit videos rank by freshness only.
- PullPush is run by volunteers and can be down or behind. When it is, the Sources tab shows Reddit as not working, and the **Explore** tab still links straight to each subreddit.

---

## Changing sources

Edit `sources.json` on GitHub with the ✏️ pencil:

- **YouTube**: add `{ "handle": "@ChannelHandle", "category": "politics" }`. The handle is the `@name` in the channel's YouTube address.
- **News-only mode:** add `"news": true` to any source to include it.
- **YouTube by channel id** (more reliable than handles): `{ "id": "UC...", "name": "Channel name", "category": "politics" }`. The id is in the channel's address after `/channel/`, or on the channel's About page under "Share channel → Copy channel ID".
- **Reddit**: add `{ "sub": "SubredditName", "category": "politics" }`. Only video posts are kept.
- **Brighteon**: add any Brighteon browse, category or channel page with `{ "url": "...", "category": "politics", "label": "Name" }`.
- **Category** must be `politics`, `health`, `liberty`, `awakening` (shown as Conspiracy & awakening), `learning` (Unschooling & homeschool), `selfreliance` (Permaculture & prep) or `other`.
- To change the site name and tagline, edit the `site` section.
- **Explore subreddit links**: edit `exploreSubreddits`. These are links only and aren't pulled into the feed.
- **Explore hashtags**: edit the `explore` section. Each group has a name and a list of tags, written without the `#`. Add, remove or rename freely.

The site republishes automatically after each change. The **Sources** tab shows which sources are working, so you can fix or remove broken ones.

## Good to know

- **X, TikTok and Instagram accounts can't be tracked automatically for free.** None of them offer a free feed, so their videos come in through links people paste (and TikToks that get posted on Reddit). Instagram doesn't let the site read a reel's title, so shared reels use the note as their title.
- **Saved videos are per browser.** Clearing browser data erases them, so export a backup now and then.
- **Brighteon and BrightNews.ai** are read from their public pages. If either site changes its layout, those sources may stop working until the updater is adjusted. Check the Sources tab.
- **Videos play from the original sites.** Nothing is downloaded or rehosted.
- **Scheduled updates stay on.** GitHub pauses scheduled jobs after 60 days without changes, so the updater makes a tiny commit every ~50 days.
