<h1><img src="pictures/mascot-header.webp" width="100%" alt="Spicy Spleen Media Toolkit"></h1>

Spicy Spleen Media Toolkit is a free Windows app that makes videos smaller, fits them under a size limit such as Discord's, and cuts the best parts from your clips without losing quality.
It also names TV shows for Plex, Kodi and Jellyfin, fixes and extracts sound, converts pictures, makes Stream Deck and OBS media, and shows what is inside a file.

**See it in 46 seconds** (opens on YouTube):

<a href="https://youtu.be/B6Vk_eRI0LY"><img src="pictures/video.png" width="480" alt="Watch the video: the mascot bites into a film strip that says Too big"></a>

![Shrink: three game clips in the list, with the quality settings beside them](pictures/shrink.png)

## Download

Get it from the [latest release](../../releases/latest). There are two files, and both are the same app:

| File | Pick this if |
|---|---|
| `SpicySpleen-Media-Toolkit-1.0.0-win.zip` | **Best for most people.** It starts fastest. |
| `SpicySpleen-Media-Toolkit-1.0.0-portable.exe` | You want one single file. It opens a few seconds slower. |

**To start:**

1. **Zip:** right-click it, choose **Extract All**, then open `SpicySpleen.exe` in the new folder. **Portable:** just open the file.
2. The first time, the app asks for FFmpeg, the free program that does the converting. Press **Download FFmpeg 8.1.1** (about 252 MB), then right-click that zip and choose **Extract All**.
3. Go back to the app. It finds FFmpeg in Downloads, Documents or on the Desktop by itself.

Nothing is installed into Windows. To remove the app, delete it. Your settings are in `%APPDATA%\SpicySpleen`.

### "Windows protected your PC"

Windows may show this the first time, because the app isn't signed (a signature costs money every year). Click **More info**, then **Run anyway**, but only if the file came from this GitHub page.

To check that your download is the real file, open PowerShell in its folder and run `Get-FileHash` followed by the file name. The SHA-256 must be:

| File | SHA-256 |
|---|---|
| `SpicySpleen-Media-Toolkit-1.0.0-win.zip` | `f60fe63b8e081ad1df8c3c5f604fb4b280dd94766ab55d686dd5285c90959acb` |
| `SpicySpleen-Media-Toolkit-1.0.0-portable.exe` | `dff88ef08c96c88e4225f8e1993169cf6d4fe43002b84153d24b5aa2fd830c17` |

## Who it isn't for

- **You use a Mac or Linux.** It is for Windows only.
- **You don't want a second download.** The app needs FFmpeg, and it isn't included.
- **You only run signed apps.** This one isn't signed.
- **You need a tested AMD or Intel graphics card.** The choices are there, but they are untested. Shrinking on the CPU doesn't use the graphics card.

## Questions

### How do I make a video small enough for Discord?

Open **Prepare for Upload**, add the video, choose **Under a size limit**, then **Discord (free) 20 MB**. The new MP4 always ends under the limit. There are also choices for Nitro Basic (50 MB) and Nitro (1 GB), and you can type your own. If a video is too long to look good at that size, the app tells you before you start. (Limits checked December 2026.)

![Prepare for Upload: three clips that will be fitted under 20 MB for Discord](pictures/prepare-for-upload.png)

### How do I shrink a whole folder of videos?

Open **Shrink**, press **Add folder**, then **Start**. The new files go beside the old ones. If you stop halfway, press Start again later: files that are already done are skipped. A folder adds the videos directly inside it, not those in its subfolders.

### Will it look worse?

A little, because shrinking always loses something. Press **Sample and compare** first: it converts 10 seconds and shows them next to your original, with an estimate of the full size.

![Sample and compare: the original and a sample side by side](pictures/compare.png)

### How do I cut clips without losing quality?

Open **Clip Cutter** and choose your folder of clips. Press **I** where the part starts, **O** where it ends and **Enter** to keep it, then **Cut clips**. **Fast** copies the video as it is, so nothing is lost and it takes seconds. The cut may start a little before your mark. **Precise** starts exactly on your mark, but makes the video again at high quality.

![Clip Cutter: a clip with its IN, ACTION and OUT marks](pictures/clip-cutter.png)

### How do I make a montage from my game clips?

Mark the clips you like in **Clip Cutter**, then open **AI Assist**. It packs still pictures of your clips, with your marks and notes, into a folder. Give that folder to an AI you choose, such as Claude. It picks the clips and the order, and you load its plan back into the app. You can accept it all at once or go through it clip by clip.

**Cut montage** then saves the pieces in a folder, numbered in order and ready for your video editor. If you add a song before you make the folder for the AI, the plan can follow the beat, and the lyrics too if you have a lyrics file (`.lrc` or `.srt`).

This is optional. The app has no AI inside and sends nothing to an AI by itself. Your recordings aren't in the package, unless you choose to add copies of your finished cuts.

![Clip Cutter with AI Assist open: a plan is loaded, with purple marks on the timeline and montage numbers in the list](pictures/ai-montage.png)

**See one made this way:** [my Predecessor montage](https://youtu.be/WWybz0515w8). The AI picked the clips and their order, and I finished the edit by hand in a video editor.

### How do I name TV shows for Plex, Kodi and Jellyfin?

Open **Media Organizer**, drop the folder with the episodes and pick the show. You see every new name before anything happens. Then press **Rename**. **Undo this job** puts everything back.

![Media Organizer: old file names on the left, new names on the right](pictures/media-organizer.png)

### Can it change or delete my original videos?

The converting tools never change, overwrite or delete your originals: they always make a new file. **Media Organizer** does rename and move your files, because that is its job, and it can undo it.

### How do I turn an MKV into an MP4?

Open **Utilities**, then **Change file type**. The picture is copied as it is, so it takes seconds and looks the same.

### How do I get the sound out of a video, or remove it?

Open **Audio**. **Extract** saves the sound as M4A or MP3. **Remove sound** makes a copy of the video without it.

### What if the app can't do what I need?

Open **Command Builder** and make your own tool. Paste an FFmpeg command, or press **Ask an AI** and type what you want: it copies a ready-made request, and you paste the command the AI gives you back in.

### Should I use the CPU or my NVIDIA card?

Both look about the same at each quality step. NVIDIA is much faster, and the CPU's files are often smaller. For a GTX 900 or 10 card, use FFmpeg 8.1.1: newer versions need a driver those cards can't get.

### Does it send my videos anywhere?

No. Everything is converted on your own PC, and your videos are never uploaded. Only Media Organizer uses the internet, to look up shows and episode titles on TMDB or TVmaze. The FFmpeg download opens in your browser.

### How do I find out what a video file is and where it came from?

Drop it on **Inspect**. It shows the format, the sound, the dates and clues about which program made it.

![Inspect: what the app found in a game clip](pictures/inspect.png)

There is more in the [user guide](docs/guide/User_Guide.md). The download has it too, also as a PDF.

## Found a bug?

Open an [issue](../../issues) and write:

- your Windows version
- the app version (it's on the **About** screen)
- what you did, and what happened
- if a conversion failed: click **Failed · Why?** on its row, press **Copy failure report** and paste the text

**Read the report before you post it:** it can show folder and file names. Please don't post private videos.

## Measured results

How much smaller the files got in **Shrink**, and how close the picture stayed to the original. VMAF is a picture score from 0 to 100; higher is closer.

| | Quality | Saved, CPU | Saved, NVIDIA | VMAF, CPU | VMAF, NVIDIA |
|---|---|---|---|---|---|
| Animation | Smallest (recommended) | 83% | 76% | 82.0 | 81.6 |
| | Balanced | 70% | 61% | 88.6 | 87.2 |
| | Highest | 49% | 37% | 92.9 | 91.0 |
| Live action | Smallest | 53% | 44% | 94.6 | 94.8 |
| | Balanced (recommended) | 24% | 10% | 98.4 | 98.6 |
| | Highest | 20% bigger | 42% bigger | 99.7 | 99.8 |

- **Live action was measured on game footage only**, not on camera footage.
- Nine animation clips and three game clips, 1080p, 20 seconds each. "Saved" is the middle clip, VMAF is the average.
- These videos were already compressed once, so Highest can come out bigger than the file you started with. Your own files will differ: **Sample and compare** shows an estimate.

## How it was made

The app was built with an AI (Claude) and designed by Spicy Spleen.

## License

The app's code is free software under the **GNU General Public License v3.0 or later** (see [LICENSE](LICENSE)).

**The branding is not covered by that license.** The Spicy Spleen name, the Spicy Spleen mascot and the logo (everything in `docs/brand/`, the artwork in `assets/` and `build/`, and the mascot animation in `pictures/`) are © Spicy Spleen, all rights reserved. Anyone distributing a modified version must use their own name and artwork.

FFmpeg is a separate program, licensed under the LGPL 2.1 or later (builds with x264/x265 are GPL); FFmpeg is a trademark of Fabrice Bellard. Third-party packages shipped with the app are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Stream Deck and Elgato are trademarks of Corsair Memory, Inc.; YouTube is a trademark of Google LLC; this app is not made or endorsed by them.

## Building (for developers)

You need Windows and Node.js.

```
npm ci
npm start            build and run
npm run build        build only
npm test             unit tests (build first: a few tests use the built files)
npm run dist         release build: release\SpicySpleen-Media-Toolkit-<version>-win.zip and -portable.exe
```

Tests that need FFmpeg look for it in the folder named by `SPICY_FFMPEG_DIR` and are skipped without it. `npm run dist` builds the app, the user guide (Markdown and PDF, `scripts/build-guide.js`) and the Windows packages (electron-builder). App icons are made from `docs/brand/Mascot.png` with `node scripts/make-icons.js <folder with ffmpeg.exe>`; third-party notices with `node scripts/third-party-notices.js`.

Comments that say "docs/34" and the like point to private working notes that aren't in this repository.
