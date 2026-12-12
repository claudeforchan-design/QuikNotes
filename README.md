# Quick Notes

A fast, offline, dark-theme note app for iPhone. Plain HTML/CSS/JS, hosted on GitHub Pages, installed from Safari with "Add to Home Screen". No Mac, Xcode or App Store needed.

## Files (all must sit at the top level of the repo)

```
index.html
style.css
app.js
manifest.json
service-worker.js
icon.svg
icon-180.png   (iPhone home-screen icon; iOS can't use SVG for this)
icon-192.png
icon-512.png
README.md      (this file; optional)
```

## Publish (Windows + browser)

1. Unzip `quick-notes.zip`: right-click it, choose **Extract All**.
2. On github.com, click **+** (top right), then **New repository**. Name it `quick-notes`, set it to **Public**, click **Create repository**.
3. On the new repo page, click **uploading an existing file**.
4. Open the extracted folder in File Explorer, select the **files inside it** (Ctrl+A), and drag them onto the GitHub page. Drag the files, not the folder.
5. Click **Commit changes**.
6. Check: the repo's main page should list `index.html` directly. If you see a folder name instead, open it. If `index.html` is in there, delete the repo and upload again (step 4).
7. Click **Settings**, then **Pages** (left menu). Under "Build and deployment", set Source to **Deploy from a branch**, Branch to **main**, folder to **/ (root)**. Click **Save**.
8. Wait 1–2 minutes and refresh. The page shows your link: `https://YOUR-USERNAME.github.io/quick-notes/`.

## Install on iPhone

1. Open the link in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. Open Quick Notes **from the home-screen icon** once while online. After that it works offline.

## Updating later

Upload the changed file(s) with the same name. GitHub replaces them. The app picks up the change the second time you open it.
