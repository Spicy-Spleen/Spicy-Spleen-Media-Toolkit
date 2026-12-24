# Spicy Spleen Media Toolkit: User Guide

Spicy Spleen Media Toolkit: tools for video, audio, overlays and stingers, images and Stream Deck media. It is a free Windows app for making videos smaller, getting them ready to upload, cutting the best parts from your clips without losing quality, making Stream Deck art and transparent stingers for OBS, fixing audio, looking inside files to see what they are, and naming TV shows for Kodi, Plex and Jellyfin (Media Organizer). It does the work with FFmpeg, a free program you download once.

This guide has one section per tool: what it is for, its options and their defaults, and what it does in plain words. The last part, "Reference for AI assistants", lists every option and default exactly, with the FFmpeg command each tool runs.

**Getting help from an AI assistant.** You can paste this guide into Claude or another AI assistant together with a report from the app (Inspect → "Copy report for AI") and ask your question. The guide tells the assistant what every tool and option does; the report tells it what is inside your file.

---

## 1. Getting started

### What you download

The app comes in two forms. Both are the same app.

- **SpicySpleen-Media-Toolkit-…-win.zip**: unzip it anywhere (for example in Documents) and run **SpicySpleen.exe** inside the folder. Recommended: starts fastest, and you can keep FFmpeg in a `bin` folder beside it.
- **SpicySpleen-Media-Toolkit-…-portable.exe**: one file you can run from anywhere. It unpacks itself each time it starts, so it opens a few seconds slower.

Nothing is installed into Windows. To remove the app, delete its folder. Your settings stay in `%APPDATA%\SpicySpleen` (delete that folder too if you want them gone).

### "Windows protected your PC"

The app is not code-signed (signing costs money every year), so Windows SmartScreen may warn you the first time. Click **More info**, then **Run anyway**, but only if the file came from the app's GitHub page. You only need to do this once per download.

### First start: setting up FFmpeg

The app does not include FFmpeg, a free program that does the converting. On first start the **One-time setup** screen helps you get it:

1. **Press Download FFmpeg 8.1.1.** Your browser downloads one zip file (about 252 MB). When it's done, right-click the file and choose **Extract All**.
2. **Go back to the app.** It looks in Downloads, Documents and on the Desktop, finds the unzipped FFmpeg by itself and uses it. If it only finds the zip, it reminds you to extract it. Unzipped it somewhere else? Press **Locate ffmpeg.exe…** and pick `ffmpeg.exe` in its `bin` folder (`ffprobe.exe` must be beside it). **Check again** looks again.

Then **FFmpeg found** shows whether your graphics card is ready for Shrink. You don't have to wait for that test: **Start using the app** works right away.

**Which FFmpeg do we recommend?** Version **8.1.1** (the "full" build), for everyone. We tested the app with it, also on a GTX 970. **Have a GTX 900 or 10 card? Then don't take a newer one:** 8.1.2 and 9.1 need NVIDIA driver 610, which those cards can't get, so Shrink would use the CPU. 8.1.1 only needs driver 570. **The one thing it can't do is read animated WebP files.** It makes them without a problem (Stream Deck screensavers, buttons and keys), and **Loop count** can change them, because the app does that itself. But when you add an animated WebP to Convert images, Inspect or one of the other Stream Deck tools, the app says "This FFmpeg can't read animated WebP. Your file is fine." **Get a newer FFmpeg**, next to that message, downloads version 9.1, which can. After unzipping, choose it in Settings with **Locate ffmpeg.exe…**. GTX 900 and 10 cards can't use the GPU with it; you can go back to 8.1.1 the same way.

**Use another version** on the setup screen opens FFmpeg's own download page. Choose a "full" build there.

Instead of step 2 you can put a folder named `bin`, holding `ffmpeg.exe` and `ffprobe.exe`, beside SpicySpleen.exe and press **Check again**. If FFmpeg is already on your Windows PATH, the app finds it by itself.

The app looks in this order: your saved location, then a `bin` folder beside the app, then the Windows PATH. Only when none of them has FFmpeg does it look in Downloads, Documents and on the Desktop.

After it finds FFmpeg, the app checks that the build has the parts its tools need (x264, x265, VP9, WebP, Opus and MP3). If one is missing, it tells you exactly which tools won't work; everything else works normally. A "full" build has everything.

The file `ffmpeg.dll` beside SpicySpleen.exe belongs to Electron (the app's window); it is not the FFmpeg program and cannot replace it.

---

## 2. How every tool works

Every tool follows the same steps:

1. **Add files**: drag files or folders onto the list, or use **Add files** / **Add folder**. A folder adds the files directly inside it (not its subfolders). Files the tool can't use are left out and counted, and so are files the app made earlier ("3 files skipped: this app made them").
2. **Choose settings** on the right. Every option has a short hint. **More options** holds the less common ones.
3. **Check where the files go** in the bar at the bottom: **Save to** (beside your files, a subfolder beside them, or one fixed folder; a tool that makes its own folder says so, for example "Voice Effects folder beside your files") and **Output file name**. To name files another way, open **More options → File name**: it shows real names, made from the first file in your list, to choose from (for example `CPU_Cartoon_Episode 1.mp4` or `Episode 1_CPU_Cartoon.mp4`). **My own…** opens a box where you write the name yourself: `{name}` is your file's name, `{prefix}` is the word this tool adds, `{ext}` is the file type, and the resulting name shows below it. Files made from the same recording never get the same name.
   **Clear list** (above the list) takes every file out of the list; your files stay where they are.
4. Press **Start**.

### Your files are safe

- **Originals are never changed or overwritten.** The app writes to a temporary `.partial` file and renames it only when the conversion finished properly. A canceled or failed conversion leaves nothing behind.
- **Existing outputs are never overwritten.** If the output file already exists, that file is skipped, so pressing Start again after an interruption only does what is left. You can choose to add a number instead (`name (2).mp4`).
- **Never bigger for nothing.** Sound bitrates and frame rates never go above your file's own: a 96 kb/s soundtrack stays at 96 kb/s instead of becoming 192 kb/s, and a 30 fps video isn't turned into 60 fps, because that only makes the file bigger, not better. The file's row says when this happened. To use exactly the values you chose, turn on the option under More options that names what it changes: **Allow a higher bitrate than your file** (Shrink, Prepare for Upload, Change file type, the Audio tools except Voice effects, Transparent WebM) or **Allow a higher frame rate than your file** (ProRes 4444). The Stream Deck tools don't have it: their frame rate never goes above your file's. (Picture sizes are fixed only where a device needs them, like the Stream Deck's screens.)
- The app refuses to start when a drive has less than 500 MB free, and it keeps Windows from going to sleep while it works.

### The queue

Files are converted one at a time (a CPU encode already uses every core). While a file is being made, the bar says "Converting" and its name, and you can **Pause** (stops after the current file; **Resume** continues), **Cancel** one file or all of them, and **Retry failed** ones. The bar at the bottom shows "File 2 of 5", the total progress (with the mascot chomping along, eating the film frames ahead of him; with Windows "Show animations" off he sits still), and after the first file an estimate of the total size. Closing the window while converting asks first. When a batch ends, **Open folder** in the bar shows the last file made, and the bar sums it up, for example "Batch finished: 3 converted · 1 already done · 1 skipped": *already done* means its new file was already there from an earlier run; *skipped* means there was nothing to do (for example a video with no sound to remove: its row says why).

Each tool's bar is about that tool: when nothing is converting, it shows that tool's own last batch (its summary, sizes and **Retry failed**, which retries only that tool's files), or "3 files" when it has no batch yet. While anything converts, every page shows the bar and which file is being done, so you can see it from any tool. In a small window the buttons move to their own row and get smaller, so nothing overlaps. When **Start** is gray, the bar says why (for example "Nothing left to do here: every file is done or can't be read. Add more files.").

Each row has a menu (**⋯**) with **Show command** (the exact FFmpeg command), **Show log** (FFmpeg's full output), **Open folder**, **Cancel this file** and **Remove from list**. "Show details" on the running row shows speed, position and the latest FFmpeg output.

### Presets

The **Preset** row at the top of the settings saves the current settings under a name (**Save…**) and brings them back with one click. Every built-in tool's list starts with **Recommended settings**: that tool's own defaults. It shows whenever the settings equal the defaults (instead of "Custom settings"), and picking it puts them back. Tools with only one setting, or none, have no Preset row (More options isn't counted), unless you saved a preset for one before. Shrink has its own two instead, Animation · recommended and Live action · recommended. Below them, **Saved presets** are the ones you saved and the ones that came with the app; Start has a **Saved presets** box too. Presets are small files in `%APPDATA%\SpicySpleen\presets`; copy them to share them. "Custom settings" means the current settings match no preset.

### Start (the wizard)

The **Start** page asks at most four questions (what you want to do, then one to three about your files) and opens the right tool with the right settings, explaining each choice in a "Set by the wizard" box. The first question has eleven answers in three groups, each with one short line under it:

- **Video:** Make a video smaller (Shrink) · Prepare a video for upload (asks *What is the video for?*: Plays anywhere · Under a size limit · YouTube, "Only if YouTube rejects your file or it's too big") · Cut the best parts from my clips (opens **Clip Cutter**) · Change file type · Work with a video's sound (asks *What do you want to do with the sound?*: Save it as an audio file · Make MP3s louder or more even · Fix surround sound that drops out or drifts · Replace it · Remove the sound · Give a voice an effect, "Android, radio, swarm and more") · Add or save subtitles (asks: *Save them from a video* or *Add them to a video*).
- **Pictures and streaming:** Convert images · Make something for a Stream Deck · Make a see-through video for OBS.
- **Files:** Organize TV episodes (opens **Media Organizer**) · What is this file? (opens **Inspect**).

Where we really recommend one answer, it has a small orange **Recommended** tag (for example Shrink's *Smallest file* for animation, *Balanced* for live action); at most one per question.

Drop files or folders on Start first and they go along to the tool you pick. The **Files** box shows what is loaded: its heading says "1 file ready" or "3 files ready", it gets a blue outline, and each video shows a picture, its name and its tracks ("1 audio · 0 subs"). One or two files get a big picture (the size of the tools' file rows) and a bigger name; three or more are a compact list that scrolls inside the box. A folder stays one row in **Files** ("12 files inside") and the tool gets the folder itself, so it opens it exactly as if you dropped it there: Convert images keeps its subfolders and layout, Media Organizer finds the season folders, Clip Cutter opens that folder. Inspect takes the first file it can read. The questions look at the files inside, subfolders included: their audio and subtitle languages (a few files of each folder are read), and **Change file type** picks MP4, or MKV when every file is already an MP4. If nothing you dropped can be used, Files says so. Type a name and press **Save to Command Builder** to keep the answers as a preset: it appears under **Saved presets** on Start, in Command Builder (under "My tools") and in that tool's Preset list.

---

## 3. Shrink

**For:** saving space: a much smaller video (often 50-80% smaller), with a small loss of quality. Re-encodes the video to HEVC (H.265). Only need a different file type? **Change file type** (Utilities) keeps the picture as it is; the line under Shrink's title links to it.

| Option | Choices | Default |
|---|---|---|
| Content | Animation / Live action | Animation |
| Quality | Smallest / Balanced / Highest / Custom | Smallest (Animation), Balanced (Live action) |
| Processing | CPU, or your graphics card (GPU) if it passed the test | CPU |
| Sound | Stereo / Clearer voices / Surround, smaller / Keep original | Stereo |
| Audio tracks | First track / English only / Keep all / Pick tracks | First track |
| Subtitles | Include / English only / Keep all as-is / None | Include |

**What it does:** re-encodes the video to HEVC and the sound to AAC (128 kb/s for animation, 192 kb/s for live action), into an MP4.

- **Content.** Animation (cartoons, anime) has flat colors and hard lines that compress very well, so it uses a higher quality number (34 on the CPU) and still looks clean. Live action uses lower numbers.
- **Quality.** *Smallest* gives the smallest files and is recommended for animation. *Balanced* is recommended for live action, which loses more detail when it is made very small. *Balanced* (bigger, cleaner) and *Highest* (biggest, finest) give a better picture and bigger files. Every step works on the CPU and on every graphics card. A quality you picked yourself, and your saved presets, keep the step they had. *Custom* is your own quality number: its box opens right under Quality, starting at the number of the step you had chosen. Lower = better picture, bigger file. (The same number is also under More options.)
- **Processing.** The CPU usually gives the smallest files but is slower. A GPU (NVIDIA, AMD or Intel) is much faster, but its files are often bigger. GPU choices only work when Settings' hardware test found them working; the test uses Shrink's own settings. When no card works, the gray **GPU** line says why in a few words ("No compatible card found", "NVIDIA driver too old") with a link to **Settings**. On older NVIDIA cards (GTX 900 and 10 series) that can't make B-frames, Shrink leaves them out by itself.
- **CPU or NVIDIA?** Each step is matched to look about the same on both, so choose by time and size. NVIDIA is much faster, its files are often bigger, and the CPU keeps more grain in busy scenes. We measured this on animation and on games: *Live action* was not measured on camera footage. The AMD and Intel numbers are **not measured**: they are careful guesses, so try one file first (**Sample and compare** helps).
- **Sound.** *Stereo* mixes surround sound to two channels (including the bass channel, without distortion): best for TV speakers and headphones. *Clearer voices* does the same with the dialogue channel louder, for films where speech is hard to hear (only for files with surround sound). *Surround, smaller* keeps every speaker (AAC in MP4, Opus in MKV). *Keep original* copies the sound unchanged (largest; may switch the file to MKV if MP4 can't hold that sound type). Each choice shows the rate your files will get, e.g. "Stereo · 96 kb/s (same as your file)".
- **Audio tracks.** Which tracks to keep. *English only* uses English tracks; a file without English audio is marked and asks you to pick a track (the app never guesses). *Pick tracks* chooses track numbers across the whole batch.
- **Subtitles.** *Include* turns text subtitles into MP4 subtitles. Picture subtitles (Blu-ray PGS, DVD) can't go into MP4 and are skipped, with a note on the row. *Keep all as-is* copies every subtitle unchanged and saves those files as MKV when MP4 can't hold them. *None* leaves subtitles out. Styled subtitles (ASS, with their fonts) lose their styling in MP4: the row warns and offers **Use MKV**, which switches File type to MKV.

| Quality number | Smallest | Balanced | Highest |
|---|---|---|---|
| CPU (CRF), animation / live action | 34 / 28 | 30 / 24 | 26 / 20 |
| NVIDIA (CQ), animation / live action | 37 / 29 | 33 / 25 | 29 / 21 |
| AMD (QP), animation / live action, not measured | 34 / 26 | 30 / 22 | 26 / 18 |
| Intel (global quality), animation / live action, not measured | 34 / 28 | 30 / 24 | 26 / 20 |

**More options:** Stereo size (Smallest / Recommended / Higher: 96/128/192 kb/s for animation, 128/192/256 for live action, default Recommended; never above your file's own audio rate), Surround size (192/256/320/384 kb/s, default 256), Language for unlabeled audio (off), Keep chapters (on), Keep original titles (off), Quality number, Encoding speed (Slow), Limit data spikes to 30 Mb/s on the CPU (on: keeps busy moments playable on older TVs and phones; NVIDIA always has this limit), Audio timing repair (off: only for audio that drifts or drops out), File type: MP4 (plays on more devices; default) or MKV (keeps every subtitle).

**On iPhone, iPad and Mac:** the MP4 carries the tag Apple's players look for (`hvc1`), so it opens there too. Change file type, Add subtitles, Replace audio, Remove sound and Clip Cutter's Fast cuts do the same for HEVC videos in MP4 or MOV.

**Output:** beside your file, named like `CPU_Cartoon_<name>.mp4` (the prefix says which encoder and content was used: CPU_, NVENC_, Radeon_, INTEL_).

**Row badges** warn about picture subtitles, a file that is already HEVC (it may not shrink much), no sound, or no video. After a file finishes the row shows "1.3 GB → 318 MB" and the percentage saved.

**If the new file is bigger than your original**, the row says so and suggests a smaller step, for example "The new file is 12% bigger than your original. Choose Smallest for a smaller file." This can happen with a video that was already compressed well. Your original is never changed, so you can simply keep it. **Try again with Smallest** (or Balanced) converts the same video once more, one step smaller, into another new file: nothing is replaced, so delete the one you don't want. At Smallest there is no smaller step, so there is no button.

---

## 4. Prepare for Upload

**For:** making a video that plays or uploads anywhere, or fits a size limit. Only need a different file type? **Change file type** (Utilities) keeps the picture as it is; the line under the title links to it.

| Option | Choices | Default |
|---|---|---|
| Made for | Plays anywhere / Under a size limit / YouTube | Plays anywhere |
| Picture size (plays anywhere) | Keep / 1080p / 720p | Keep |
| Size limit (size limit) | Discord (free) 20 MB / Discord Nitro Basic 50 MB / Discord Nitro 1 GB / Your own limit | Discord (free) |
| Limit (MB) (your own limit) | 1 to 100,000 | 25 |
| Bitrate (YouTube) | YouTube's recommended / Quality-based (CRF 18) | YouTube's recommended |
| Sound (YouTube) | Stereo / Stereo + 5.1 | Stereo |

- **Plays anywhere:** a high-quality H.264 MP4 for websites, phones and TVs (CRF 18) with AAC 192 kb/s stereo (never above your file's own), fast start, same frame rate. **Picture size** keeps the picture as it is, or makes a bigger one smaller (1080p or 720p): never enlarged, always the same shape, and a vertical video goes by its width (1080p is 1080×1920). The row says what happens, e.g. "2160p → 1080p". A few older devices may not play it. Output in `Upload_Ready`. (Called "General" before; presets and remembered settings made before then keep the choice they had, YouTube if none was saved.)
- **YouTube:** YouTube re-encodes everything. If your video is already MP4, upload the original. Use this for files YouTube rejects or that are too big to upload. It follows YouTube's own published "Recommended upload encoding settings", but never makes a file bigger: video and sound are never encoded above your file's own bitrate (the row says so when that happens). The settings: MP4 arranged for fast start, H.264 High profile with 2 B-frames and a closed keyframe group of half the frame rate, 4:2:0 color, the same size and frame rate as your video (interlaced video is deinterlaced), AAC at 48 kHz: 384 kb/s stereo or 128 kb/s mono. The bitrate comes from YouTube's table for the picture size (for example 8 Mb/s for 1080p at 24-30 fps, 12 Mb/s at 48-60 fps), or your file's own bitrate if that is lower. *Quality-based* uses CRF 18 instead: the size follows how busy the picture is, capped at your file's bitrate. *Stereo + 5.1* (only for 5.1 sources) makes two sound tracks, stereo 384 kb/s and 5.1 at 512 kb/s, as YouTube recommends. HDR videos get a warning: this makes a normal (SDR) file; upload the original HDR file instead. Output in `YouTube_Ready`.
- **Under a size limit:** for Discord, email and other sites with a limit. Choose one or type your own; the picture is made smaller when it has to be. It makes an H.264 MP4 that always ends under the limit you choose: Discord free 20 MB, Nitro Basic 50 MB, Nitro 1 GB (limits checked December 2026), or your own number. 1 MB counts as 1,000,000 bytes, so the file fits however the site counts. The app works out the video bitrate from the length (with a small safety margin) and makes the file in two passes: the first reads the whole video to plan, the second makes it; the progress runs once from 0 to 100 over both. It never goes above your file's own bitrate and never enlarges. When the bitrate is too low for the picture size, the picture is made smaller, keeping its shape (vertical video too). Each row says the plan before you press Start, for example "1080p → 720p to fit 20 MB" (ⓘ shows the exact size and bitrates). Sound: the first audio track as AAC stereo (mono stays mono), 64-128 kb/s depending on the room. If a video is too long to look good at that size, an orange note says roughly what length would work: cut it in **Clip Cutter**, or go on anyway. If your file already fits, the row says so: you can upload the original as it is. After making the file, the app checks its real size; if it is over, it makes it again a little smaller (three tries at most). If it still doesn't fit, no file is kept and the row says why. A video whose length is unknown can't be fitted (change its file type to MP4 or MKV first). The finished row says the size, for example "Under 20 MB: 19.10 MB, counting 1 MB as 1,000,000 bytes" (the row's own size counts 1 MB as 1,048,576 bytes, so it reads a little smaller). Output in `Under_20MB` (`Under_50MB`, `Under_1GB`, ...).
- **Elgato Marketplace** is no longer here: it is a ready-made tool in **Command Builder** (see section 11).

---

## 5. Clip Cutter

### What it is for

Clip Cutter turns a folder of recordings (for example a night of Xbox or PC game clips) into short, ready-to-use cuts. The normal way of cutting is **lossless**: the part you keep is copied as it is, so there is no quality loss and it takes seconds. Your original clips are never changed.

### Quick start

1. Press **Choose folder…**, or drop a folder on the page. Clip Cutter lists the MP4, MOV, MKV and M4V clips directly in it (not in its subfolders).
2. Watch the first clip (**Space** plays and pauses). It already has a suggested start, action and end, placed around its loudest moment.
3. Move the start and end if you like: go to the right picture and press **I** (start) or **O** (end).
4. Decide: **Enter** = Keep, **M** = Maybe, **X** = Reject. The next clip opens by itself.
5. When you're done, press **Cut clips** (the button counts them, for example "Cut 12 clips").
6. Press **Open folder** in the message below the clips to see your cuts.

You can stop at any time. Your marks, labels, tags and decisions are saved for each folder, and the last folder opens again next time. **Recent** lists folders you opened before. **Forget** there removes a folder's marks, labels and tags, never its clips or cuts. To forget every folder at once, use **Settings → Clear Clip Cutter history** in the sidebar.

### IN, OUT, ACTION and Around

- **IN** is where the cut starts, **OUT** is where it ends. Everything outside them is left out of the cut.
- **ACTION** is the moment it's all about: the kill, the goal, the fall. It always stays between IN and OUT. It isn't needed for cutting; it helps you place IN and OUT.
- **Around** (the **A** key) sets IN and OUT around ACTION in one go: 8 seconds before it and 4 seconds after it. You can change both numbers in Clip Cutter's **Settings** (the gear at the bottom).

A quick way to work: go to the big moment, press **Shift+A** (ACTION here), then **A** (Around).

You can also drag the marks on the timeline. **Ctrl+Z** undoes the last mark.

### Keep, Maybe and Reject

- **Keep:** use this clip. **Cut clips** cuts every Keep that isn't cut yet.
- **Maybe:** not sure yet. If there are Maybes when you press Cut clips, the app asks what to do: look at them first, cut them too, or cut only the Keeps. Maybes that are cut go into their own `Maybe` folder inside your cuts folder, and they stay Maybe.
- **Reject:** don't use this clip. It is not cut, and it stays where it is.

Click the same button again to clear a decision. If you change a Maybe to Keep after it was cut, cutting again puts it in the main folder and moves the one in `Maybe` to the Recycle Bin.

### Fast or Precise

Choose at the bottom of the page. **Fast** is the default and right for most clips.

| | Fast | Precise |
|---|---|---|
| Quality | Lossless: copied as it is | Re-encoded at high quality |
| Starts | At your mark, or a little before it | Exactly at your mark |
| Speed | Seconds | Slower |
| File type | The same as the clip | Always MP4 (H.264) |

**Why Fast may start a little early:** a video has a full picture only now and then (a *keyframe*); the pictures between them store only what changed. A lossless copy has to start on a full picture. When you set IN, Fast therefore moves it back to the nearest keyframe before it, and the line under the timeline says how the cut will start. If that keyframe is more than 2 seconds back, IN stays where you put it and a warning tells you where the cut will really start.

**Only one clip needs an exact start?** Press **E** on that clip. It is cut Precise, and the others stay Fast.

Precise keeps the resolution, the frame rate and the sound. (Sound that an MP4 can't hold becomes AAC, and the clip's row says so.) HDR clips can only be cut Fast.

### Labels, tags and file names

- **Label** (the **L** key): a few words about the clip, such as "triple kill". Press **Enter** in the box to keep the clip and go on.
- **Tags** (keys **1** to **9**): quick words you click on or off. The app starts with Kill, Multi-Kill, Funny, Fail, Clutch and Reaction.

**New name** shows what the cut will be called: the game, the date and time, and your label, for example `Halo Infinite – 2026-12-20 21-14-05 – triple kill.mp4`. For Xbox recordings, the game and the time come from the file's name. For other clips, the clip's own name and its file date are used. Without a label, the name uses the tags, or the word "cut" when there are none.

In Clip Cutter's **Settings** you can change:

- **Name pattern:** the parts of the name: `{game}`, `{date}`, `{time}`, `{label}` and `{tags}`. A part that is empty is left out.
- **Clip cushion:** extra time on both sides of your marks, 0.5 or 1 second, in case you mark tightly (normally None). Fast adds it only at the end, because it already starts a little early.
- **Around:** the seconds before and after ACTION.
- **One subfolder per game:** sorts your cuts into a folder for each game (normally off).
- **Tags for the number keys:** your own words, up to nine.

### Where your cuts go

Cuts go into a `Clip Cutter` folder inside your clips folder. **Change** beside **Save to** picks another place, and the app remembers it for that clips folder. **Reset** goes back to the normal place.

**Changing a clip after it was cut.** The clip then says "Changed, will replace". Press Cut clips again: the app asks once, makes the new cut, and only then moves the old one to the Recycle Bin. If the old cut is no longer exactly the file the app made (because you edited it, for example), it is left alone and the new cut is saved beside it. If you deleted a cut yourself, you can simply cut the clip again.

**What can go to the Recycle Bin:**

- An old cut, after its new cut is finished (see above).
- Your rejected clips, but only when you ask for it: click "3 rejected" above the list. The app shows which clips they are and asks first. **These are your original recordings.** Cuts made from them stay.
- Montage cuts that a newer AI plan replaces.

You can restore all of it from the Recycle Bin. If Windows can't put a file there, the file stays where it is.

### Save frame

**Save frame** (the button by the player, or the **S** key) saves the picture on screen as a full-size PNG. It always comes from the original clip, also when a preview copy is playing, and never shows the AI Preview.

The picture goes into a `Frames` folder inside your Save to folder, named after the clip and the time (`Clip name 0m12.345s.png`). An existing picture is never overwritten: `(2)` is added. A short message says the name, with **Open folder**.

Saving a frame is not a cut: your marks and Keep / Maybe / Reject don't change. While you type in a box, S types a letter instead. In HDR clips the colors aren't converted, so the picture may look washed out (the message says so).

### AI Assist (optional)

You don't need this to cut clips. **✦ AI Assist** (everything purple) lets an AI such as Claude choose and order your best clips into a **montage**. The app doesn't contain an AI and **sends nothing itself**: it makes a folder, and you decide whether to give that folder to an AI.

**Before you start,** mark your clips Keep or Maybe. The AI only sees still pictures, so a label, tags or a note help it a lot.

**Step 1: Make the AI package.** Press **Export for AI…**. You can say what montage you want ("45 seconds, funny ending"), and add notes for each game. Under **More options** you can also add a PDF of the pictures, or copies of your finished cuts. The package is a new folder, `_AI_Package` with the date and time, in your Save to folder.

**Step 2: Give it to an AI, then load its plan.** Upload the files from the package to your AI and ask it to follow `README.md`. Copy its whole reply, press **Import AI plan…** and paste it there (or open the file it gave you). Its suggestions show as purple marks on the timeline. **Accept the plan** uses them all at once, and one Ctrl+Z undoes that. You can also go through them clip by clip with **Accept**, **Adjust** or **Dismiss**. The AI can make a clip longer than your marks, never shorter.

**Step 3: Cut the montage.** Press **Cut montage**. The pieces go into a `Montage` folder, numbered in order (`01 – …`), with a text file, `Montage list.txt`. Put them in your video editor in that order. Your normal cuts stay as they are.

**Extra help for the AI, all optional:**

- **Moments** (the **K** key or **+ Moment**): mark up to 8 important moments in a clip, each with a word such as "stun". The AI gets two extra pictures of each. They show as a yellow ★; drag one to move it.
- **Note:** a few sentences about the clip, up to 600 characters. Press **Win+H** to talk instead of typing. Drag the bottom edge of the box to make it taller.
- **Song:** press **Add song…** to fit the montage to music. The app measures the beats and strong hits, and reads the lyrics if you have an `.lrc` or `.srt` file. Using someone else's song can stop a video from earning, so check the song's license.
- **AI Preview:** shows on the video what the AI will see.
- **Kill-feed box:** the pictures in the package are small, so a kill feed in a corner is hard to read. Turn on AI Preview, press **Add kill-feed box** and drag the box over the kill feed. The AI then gets the middle of the picture, with the kill feed enlarged under it. You do this once per game. **Use full frame** removes the box.

Moments, notes and AI Preview appear after you open AI Assist, or in a folder that already has them.

**What goes into the package:**

- Sheets of still pictures from your Keep and Maybe clips.
- For each of those clips: its file name, size, length, date and technical details, the game, your marks, label, tags, note and moments, and where it is loud.
- What you typed in the export window: the montage you want, notes for the games, and song timings.
- If you added a song: its name, length, beats, loudness and lyrics.
- The names, dates and lengths of clips you haven't reviewed yet. Tick the box in the export window to send pictures of those too.
- Only if you chose them: the PDF, and copies of your finished cuts.

**What doesn't go in:**

- Folder paths, which can show your Windows name.
- Your original recordings, and the song itself.
- Rejected clips.

### Keyboard shortcuts

**All shortcuts** at the bottom of the page shows the same list.

| | Key | What it does |
|---|---|---|
| **Play** | Space | Play / pause |
| | ← / → | One frame back / forward |
| | Shift + ← / → | One second back / forward |
| **Mark** | I | Start (IN) here |
| | O | End (OUT) here |
| | Shift + A | ACTION here |
| | A | Start and end around ACTION |
| | Ctrl + Z | Undo the last mark |
| | K | Add a moment here (for the AI) |
| | Delete | Remove the selected moment (for the AI) |
| **Decide** | Enter | Keep, then next clip |
| | M | Maybe, then next clip |
| | X | Reject, then next clip |
| | ↑ / ↓ | Previous / next clip |
| **Other** | 1–9 | Tags on / off |
| | L | Type a label (Enter there: keep, then next clip) |
| | E | Cut this clip Precise |
| | S | Save the frame on screen as a picture (PNG) |
| | Esc | Leave a text box (the keys work again) |
| | Win + H | Talk instead of typing (Windows voice typing, in a text box) |

The two keys for moments work, and are listed in the app, once the AI items are shown.

### Common problems

- **A clip doesn't play.** The app makes a small preview copy, for watching only; the cuts still come from the original. If that fails too, it says "This clip can't be shown right now. It can still be cut.", with **Try again**. Some clips from old cameras play their sound with a black picture: they can be cut too, but you can't see where.
- **"This folder isn't there anymore (renamed, moved or drive unplugged)."** Plug the drive in and open the folder again: your marks are still there. Did you rename or move the folder? Choose it in its new place, and the app recognizes the clips and goes on where you were. **Forget** is only for folders you no longer need.
- **"1 clip is an exact copy of other clips in this folder, so it's set aside…"** You don't have to review the same clip twice. It is not cut and never deleted. **Show them** goes to the first one. To use a copy as its own clip, click it in the list and press **Review anyway**.
- **The number keys or letters don't work.** You are probably still typing in a box. Press **Esc** first.

---

## 6. Stream Deck

Screensavers, buttons and key art, made **for Stream Deck** devices (15-key MK.2 and XL). The page has a color tip: the Stream Deck screen looks flatter than a monitor, so raise saturation 10-20 and contrast 10-15, and judge your artwork at 144×144, 100% zoom.

The page has five tabs: **Screensaver**, **Button**, **Split across keys**, **Cut image grid** and **Loop count**. Under the tabs, one line says what the open tab does. The file and settings boxes stay in the same place on every tab (also in this section's other pages). No Stream Deck tool makes a frame rate higher than your file's.

### Screensaver
"One video across the whole screen while your Stream Deck is idle." A looping full-screen animated WebP, no sound. **Device:** 15-key (480×272, quality 85, default) or XL (1024×600, quality 65). **Frame rate:** 15 fps (Recommended) or 30 fps (smoother, much bigger file); never above your file's own rate (a 10 fps GIF stays 10 fps). **Fit:** Fill the screen (Recommended: crops the edges), Show everything (black bars) or Stretch (changes the shape); the row says in plain words how much is cropped, barred or stretched for your video. A video over 1 minute gets a note: "Long videos make very big files, and the Stream Deck app may cut them short. A short loop works best." Output `<name>_15Key_480x272_Screensaver.webp` (choices other than the defaults add `_30fps`, `_Bars` or `_Stretch` to the name). **Make a stencil** opens the stencil page with that device's layout: 960×544 for the 15-key (exactly twice its screensaver) and 1536×900 for the XL (exactly 1.5 times its screensaver), so you can design the screensaver and the keys from one master.

### Button
"One animated picture for a single key." 144×144 WebP at 15 fps. **Playback:** Loop continuously (default, `<name>_Loop.webp`) or Play once and stop (`<name>.webp`). **Shape:** Stretch to square (default, as the original scripts) or Crop to square (keeps proportions). Keep animated keys under 1 MB.

### Split across keys
"One video cut into a small animation for each key." Cuts one "master" video into one animated WebP per key (`r1_c1.webp`, `r1_c2.webp`…, 144×144, 15 fps, looping), lined up with the gaps between the physical keys, in a `<name>_15Key_Keys` folder. Make your master at the layout's size. **Layout:** 15-key (MK.2) 960×544 calibrated (default; it matches Elgato's published drawing exactly); XL (32-key) 1536×900, **Elgato's official layout** (from Elgato's own pixel drawing of the XL, scaled 1.5 times; the default for XL); and three older layouts, kept for masters made with them (15-key 912×528, XL 1542×738, XL 1488×720). Other sizes are scaled to cover and center-cropped, with a note. Each key is checked against Elgato's 1 MB advice. The preview shows your video with the keys outlined.

**Make a stencil** (beside the tab's line) opens the stencil page for the layout chosen: a PNG to lay over your design so you see exactly where the keys are. No input file needed: press **Start** and, the first time, choose where to save (the app remembers the folder). **Style:** Black mask (clear keys, black gaps; default), White stencil (white sheet with key holes), Template (white page, black keys). **← Back** returns to the tab you came from.

### Cut image grid
"Cuts one image full of small pictures into separate PNG files." Row by row (`<name>_Sprites\<name>_001.png`…). Columns and Rows (default 5×5); Cell size: fit the grid (default) or a fixed size (1024×1024).

### Loop count
"Sets how many times a finished key animation plays: forever, or a number you choose." Changes animated WebPs without recompressing them (only the loop setting inside the file changes). The app does this itself, so it works with every FFmpeg version, and without one. **Make:** Both (loop continuously and play 3 times, default), Loop continuously, Play 3 times, or a custom number. Copies go to `SPS_Loop_Outputs\LoopForever` and `\Play3Times`.

---

## 7. Overlays & Stingers (see-through video for OBS and video editors)

Three tabs: **Transparent WebM**, **ProRes 4444** and **Add sound**, each with one line under the tabs saying what it does. The page tip: use Transparent WebM for stingers and overlays in OBS; use ProRes 4444 only when an editor asks for it (much bigger files).

### Transparent WebM
Turns a see-through video into a WebM for OBS. Your video must already be see-through (for example an After Effects export with alpha): this doesn't remove a background. A WebM with a see-through background (VP9 with alpha). **Quality:** Short stinger (CRF 16, best), General (CRF 22, default), Long loop (CRF 30, smaller), or a custom number (lower = better and bigger). **Sound:** Half volume (default: stinger sounds are often too loud next to your microphone), Full volume, No sound; sound becomes Opus 192 kb/s. Warns when your file has no transparency. Output `Transparent_<name>.webm`.

### ProRes 4444
Your video must already be see-through, as for Transparent WebM: this doesn't remove a background. Turns it into ProRes 4444 (with its transparency) for editors that need it, with PCM stereo sound. **Frame rate:** 30 fps (default), 60 fps, or the same as your file; 30 or 60 never go above your file's own rate (a 30 fps stinger stays 30 fps). Output `ALPHA_<name>.mov`. These files are big: it is an editing format.

### Add sound
Puts your own sound file on a transparent WebM stinger without touching the picture. For each video row, drop the sound file on the row (or use **Choose file…**). The sound becomes Opus 192 kb/s and is padded or cut to the video's length. Output `<name>_FINAL.webm`. The video must be VP8, VP9 or AV1 (what WebM holds).

---

## 8. Audio

Save, fix, change or remove sound. Six tabs: **Extract**, **Normalize MP3**, **Repair to stereo**, **Replace audio**, **Remove sound** and **Voice effects**, each with one line under the tabs saying what it does.

### Extract
Saves the sound of a video as an audio file. **File type:** M4A (AAC 192 kb/s, keeps the channels, so 5.1 stays 5.1; default; `Audio_<name>.m4a`) or MP3 (stereo 192 kb/s, plays almost anywhere; `<name>.mp3`). **Audio track:** 1 = first (default). Advanced: Keep chapters (off).

### Normalize MP3
Makes MP3s play at the same loudness (-16 LUFS, peaks under -1 dB) into a `Normalized` folder. **Accurate (two passes)** (on, default) measures each file first, then applies one even correction, which sounds more natural; off is one pass, like the original script. Accurate takes about twice as long.

### Repair to stereo
"Fixes surround sound that drops out or drifts. Saves a clean stereo audio file." It takes one track, mixes it to stereo AAC 128 kb/s and repairs its timing. Output `RepairedStereo_<name>.m4a`. **Audio track:** 1 (default).

### Remove sound
Makes a copy of a video without its sound. Nothing is re-encoded, so it takes seconds: same picture, same file type. Video, subtitles, chapters, fonts and cover art are kept. A file without sound is skipped and its row says so. Other data tracks in MP4s (for example from a camera or phone) aren't copied; the row says so. Output `NoSound_<name>` with the same extension.

### Voice effects
"Turns a voice recording into a character. Works best without music." Six effects, tuned by ear. **Tick one or more:** each ticked effect makes its own file from each recording, and the row and **Output file name** say how many ("3 files"). With none ticked, Start is gray ("Tick at least one effect."). After a batch you can tick another effect and press Start: only the new one is made. The effects: **Android** (default, a clean voice with a faint digital double), **Rogue signal** (close and clear, with a darker voice behind it), **Swarm** (many voices speaking as one), **Cosmic** (huge and deep, in a giant hall), **Machine** (the classic robot voice) and **Radio** (a crackly transmission). Results go into a **Voice Effects** folder beside your recordings (or inside the folder you chose at **Save to**), so adding the same folder again doesn't pick them up. A sound file gives a new sound file, `<name>_Android.mp3` (MP3, default) or `.wav` (**Sound files:** MP3 or WAV). A video gives a copy with the picture copied as it is (not re-encoded) and the new voice as AAC, exactly as long as the video. MP3 and AAC are always 192 kb/s, also for a smaller recording: the effects add new sound (echo, stereo, noise) that a low bitrate would lose. MP4, MOV and MKV keep their type, other types become MKV. Only the first sound track is used; subtitles and other tracks are left out. A video without sound is skipped, and its row says so. Every effect except Radio needs FFmpeg's **rubberband** filter, which "full" FFmpeg builds have; without it, Settings lists it under missing parts and a failed row says so in plain words. **Change it in Command Builder** (beside the tab's line) opens the ticked effect's FFmpeg command in the Command Builder editor, to change it or take it to an AI; this tool stays as it is. It works with exactly one effect ticked. Command Builder also comes with a ready-made card, **Voice effect: Radio**.

### Replace audio
Swaps the sound of a finished MP4 for another audio file, without re-encoding anything. Drop the audio file on each video's row (or use **Choose file…**). Keeps the video and subtitles. The audio should be AAC, MP3 or AC3 for MP4 players. Output `ReplacedAudio_<name>.mp4`.

---

## 9. Inspect

**For:** finding out what a file is, how it was made, and what might be wrong with it. Drop a video or audio file (or **Choose file**).

The quick look (a second or two) reads the file's details and the start of the file: codecs, size, tracks and languages, the settings x264/x265 wrote inside the video, the software that made or last saved it (YouTube, HandBrake, OBS, Adobe, Apple, DaVinci Resolve, FFmpeg-based tools…), the earliest date the copy could be from (from the FFmpeg version that wrote it), the device and GPS location if recorded (a privacy warning: remove metadata before sharing), date clues (a copied file has "Created" later than "Modified"), and whether an MP4 is arranged for streaming ("fast start").

**Deep scan** (a button) reads the whole file once: interlacing, black bars (with the crop that removes them), black and frozen stretches (black at chapter starts is marked as normal), scene cuts, how many new pictures per second really appear (animation "on twos"), whether the frame rate is steady or variable (allowing for MKV's millisecond rounding), loudness (with what is normal for TV, film and online video), silent surround channels, the highest frequency the sound reaches (low treble is explained: a low bitrate per channel, or an earlier lossy copy), bitrate over time (a graph) and keyframe spacing. It also measures the real bitrate of each track and warns when an MKV's statistics tags describe an earlier version of the file. While it runs, the same progress bar with the mascot as in the other tools shows how far it is (with Windows "Show animations" off, the mascot stays still).

**The file's picture** shows at the top left as soon as the file is read (the same size as in the tools' file rows); sound files show the sound icon.

**Look closer.** After a deep scan, one wide box below the findings holds the bitrate graph, the sound spectrum and the video. One white line runs across the bitrate graph and the sound spectrum. Click or drag on either graph: the line moves on both and shows the time (for example 0:07.6), and the video on the right shows that moment ("Video at 0:07.6"). The video ends level with the sound spectrum, so the whole box fits in the window. Below them, side by side, are a line on how to read the spectrum and the video's time. In a small window the video is shorter than the graphs and sits at the top, with its time right under it. A sound file has no video, so its spectrum uses the full width. No play button and no sound. Both graphs use the file's own time, so the line is at the same moment on both, also when the sound is shorter than the video or starts later (the spectrum then covers only the time the sound plays). The bitrate graph draws each second across its own time; the last second of a video is often shorter than a second, so it can look lower. The picture comes from the app's own player; for video types it can't play (for example AVI or old camera MPEG-4), FFmpeg makes a still when you let go of the line. If that fails too, the box says "No picture for this video type". A video without sound says "This video has no sound, so there's no sound spectrum." where the spectrum would be; the line and the video still work on the bitrate graph.

All findings are clues, not proof. **Try these tools** suggests tools for the file and opens them with the file loaded. **Copy report for AI** copies the whole report with a short request in front, ready to paste into an AI assistant (together with this guide). The request also tells the AI what the report holds and what it can still ask you for: the complete ffprobe data, a screenshot of Look closer, or a deep scan if you haven't run one. It has the file's name but no folder paths, because a path can show your Windows name.

**Raw details** (press **Show**) lists every track, setting and chapter as ffprobe reads it (this used to be Utilities → File info). **Copy raw details** copies that list; **Copy ffprobe data (JSON)** copies ffprobe's own data, for experts and other programs (with the file's name, without its folder). **Full report** (press **Show**) is the whole report as text, and **Copy full report** copies it. The copy buttons work without opening the boxes. **Copy raw details**, **Copy full report** and saved reports do have the file's full path.

**Save report** saves the report as a text file and a JSON file (plus the sound spectrum picture after a deep scan) in `Documents\SpicySpleen Reports`; **Reports folder** opens that folder. Nothing is saved unless you press it. A report saved before a deep scan is updated when the scan finishes. To save every report automatically, turn on **Settings → Inspect → Always save Inspect reports**.

---

## 10. Utilities

Small jobs, done quickly. Four tabs, each with one line under the tabs saying what it does: **Change file type**, **Save subtitles**, **Add subtitles** and **Convert images**.

- **Change file type** ("Same picture, different file type. Takes seconds."): puts video into MP4 (default, plays almost anywhere), MKV or MOV **without re-encoding**. MP4/MOV: text subtitles become MP4 text, picture subtitles are left out, and sound those files can't hold (DTS, TrueHD, Vorbis) becomes AAC with the same channels. MKV keeps everything.
- **Subtitles** are two tabs:
  - **Save subtitles** ("Saves a video's text subtitles as SRT files.") saves every text subtitle track as its own `.srt` file (`Subs_<name>_0.srt`…, numbered from 0). Styled (ASS) subtitles become plain text; picture subtitles can't become text and are skipped.
  - **Add subtitles** ("Puts SRT files into an MKV or MP4.") puts SRT files into an MKV or MP4 as new subtitle tracks, in a new file of the same type (`Subtitled_<name>`). Video, sound, the subtitles already in the file (with their language, name and on/off), fonts, chapters and cover art are copied as they are; nothing is re-encoded except the new subtitles. Add the videos, then give each its SRT files: **Add SRT files…** on its row, drop SRTs on its row, or drop them anywhere on the page, where each goes to the video whose name it starts with (`Movie.en.srt` → `Movie.mkv`; the app never searches your disk for them). Each SRT gets a line with its **Language** (guessed from the name, e.g. `.en.` or `.French.`, only for languages the app knows; otherwise "Not set", which still works), a **Label** (the name players show; `forced` and `sdh` in the file name fill it in), and **Forced** (shown even when subtitles are off; `forced` in the name ticks it). New tracks come after the existing ones and are switched off. An SRT that isn't UTF-8 (older files from Windows) says "Not UTF-8, read as …" with the code page guessed from its language: if letters look wrong in the result, pick another there. An empty file, or one that isn't an SRT, says so on the row, and Start waits until you remove it. MP4 notes: MP4 always marks one subtitle track as on (FFmpeg switches on the first one when none is; in MKV they all stay off), and an extra data track (such as GoPro telemetry) isn't copied; a timecode is kept.
- **Convert images** ("One picture or whole folders, to JPEG, PNG or WebP."): converts pictures (PNG, JPEG, WebP, GIF, BMP, TIFF) to the **File type** you choose: **JPEG** (the same high quality as before), **PNG** (every pixel kept) or **WebP** (**Smaller file**, quality 90, or **Lossless**). **Size:** **Keep size**; **Make smaller** (the longest side at most the number of pixels you give); or **Fit on a transparent square** (the size you give, the picture centered with see-through edges: for icons; not for JPEG, which can't be see-through). No size makes a small picture bigger. JPEG puts see-through areas on white. The row says when quality or transparency is lost, and that animated pictures give their first frame. Photos with a rotation tag come out upright. Add single pictures or whole folders: subfolders are included and the folder layout is kept, in a `Converted_Images` folder beside the pictures (or inside the folder you added); a later run never picks up that folder. Two pictures that would get the same name (`logo.png` and `logo.jpg` to JPEG) both survive: the second becomes `logo (2).jpg`.
- **File info** is now part of **Inspect** (section 9): drop the file there and press **Raw details → Show**.

---

## 11. Command Builder (build, save and reuse your own tools)

**For:** saving an FFmpeg command you use often as a tool of your own. It then works like every other tool: add files or folders, press Start, watch the queue, with the same safety rules (writes to `.partial` first, never overwrites anything). Your tools carry a **Custom** badge.

**Supplied with the app:** Command Builder starts with ten ready-made examples. Each is added once: you can edit or delete them like your own (a deleted one doesn't come back), and they never replace anything of yours (if you already have a preset with the same name, yours stays and the example is left out).

- **1080p cartoon, smallest** (a Shrink preset: Animation, Smallest, CPU). Great for cartoon Blu-rays at 1080p. For 4K, choose Balanced.
- **Live action, highest quality** (a Shrink preset: Live action, Highest, CPU).
- **Under 20 MB for Discord** (a Prepare for Upload preset: Under a size limit, Discord (free) 20 MB).
- **Voice effect: Radio** (a Voice effects preset: Radio). Works on sound files and videos; best on a voice alone, without music.
- **Vertical video for Shorts** (a tool): a 1080×1920 MP4 for Shorts, TikTok and Reels (H.264, AAC stereo). It fills the whole frame and keeps the middle: a wide video loses about two thirds of its picture at the sides, and a 1080p one is enlarged, so it looks softer. Works without sound too.
- **Short GIF** (a tool): the first 5 seconds as a GIF that repeats, 480 wide (never enlarged), 12 frames per second, with colors picked from the clip itself. No sound. A busy clip can be several MB. For another moment, cut it in Clip Cutter first.
- **Make it 1080p** (a tool): a 4K or 1440p video as a 1080p MP4 (H.264, AAC stereo). A vertical video becomes 1080×1920; a smaller one is never enlarged. Works without sound too.
- **Even out a video's loudness** (a tool): brings quiet and loud parts closer together (-16 LUFS, AAC stereo) and copies the picture unchanged into an MP4. A video without sound is skipped, and its row says so. Old video types an MP4 can't hold (WMV, FLV) fail: use Prepare for Upload first.
- **Make a WebM (VP9)** (a tool): the first video track as VP9 at CRF 30 and the first sound track as Opus 128 kb/s stereo (5.1 is mixed down; a video without sound works too), in a WebM. VP9 is slow to encode. Not see-through: for OBS stingers use **Overlays & Stingers**.
- **Elgato Marketplace video** (a tool): 1920×1080 (black bars where the shape differs, never stretched), 30 frames per second, H.264 High profile level 4.1, CRF 18, AAC 192 kb/s stereo 48 kHz, fast start, no subtitles, chapters or metadata. It always makes 1920×1080 at 30 fps, as the Marketplace requires, even from smaller or slower videos. It does **not** check the result against the Marketplace rules (Command Builder runs one FFmpeg command per file); open the result in **Inspect** to check it, and check the upload size limit yourself. It is marked "Supplied with the app", runs without the confirmation question, and you can edit or delete it like your own tools (a deleted one doesn't come back).

**The page:** the ways to make a new tool are at the top, under **Make a new tool**: **Paste a command**, **Import a .json or .bat file…** and **✦ Ask an AI…** (purple, like every AI feature). Your saved tools and presets are below them, under **My tools** (click a card to open it, **Edit…** to change it).

**Ask an AI…** on the main page opens the Ask an AI window with a box, **What should it do?**. Type it, then press **Copy request and open the editor**: the ready-made request (with your text as "What I want") is copied, and a new tool opens with your text as its description. Paste the request into Claude or another AI assistant, then paste the command it gives you into the Command box. A purple line above the box reminds you, with **Copy again**; it goes away when you paste a command. **Show the request** lets you read it first.

**Making a tool.** Three ways:

1. **New tool:** paste a whole FFmpeg command, for example `ffmpeg -y -i "my video.mp4" -vf yadif -c:v libx264 -crf 20 result.mp4`. The app turns your input file into `{input}` (each file you add goes there) and the output into `{output}` (the app names each result), removes `-y` (the app never overwrites), cuts off anything a command prompt would run after it (`&&`, `|`, `>`), and lists every change so you can see what happened. The command is shown with "your file" and "new file" chips.
2. **Save as my tool:** in any built-in tool, open a file's menu (**⋯**) → **Show command** → **Save as my tool**, then change what you like.
3. **Import:** pick a BAT file and choose its FFmpeg line (BAT variables such as `%%a` are recognized), or a tool file someone shared (`.spicytool.json`).

**The editor:** Name, Description (one line, shown on the tool's card), Color, Command, and Notes ("what this does and why": only for you, and included in "Ask an AI" and failure reports). Results are named `<Tool_name>_<file name>.<type>`.

**Options under the command.** Below the Command box, every part of the command gets its own row: a plain name and a one-line explanation, the raw option (for example `-crf`), and a box or list to change it. Changing a row changes only that value in the command, and typing in the command updates the rows, so you can use either. A few things to know:

- Lists only offer what your PC can use: encoders found in your FFmpeg, and graphics-card encoders only when the hardware test passed. Choices such as Encoding speed, Tune and Rate control follow the encoder in the command.
- Options the app doesn't know still get a row with a text box; nothing is dropped. Filters (`-vf`, `-af`, `-filter_complex`) and `-x265-params` stay one text box each.
- Notes and warnings appear on the rows they're about, for example whether `-ss` sits before or after the input, `-t` winning over `-to`, a quality option the encoder ignores, or a maximum file size that cuts the video off.
- The **Output format** row picks the file type (mp4, mkv, webm…) and warns when the codecs don't fit it (WebM needs VP9 or AV1 with Opus or Vorbis; MP4 can't hold SRT or ASS subtitles).
- A part the app can't read with confidence (for example a quote that is never closed) is shown as "Not read" and kept exactly as written.
- Every option row starts with a small box. Click it to take the option out of the command: the box becomes a red ✕, the row is struck through and marked **off** (switches such as "No subtitles" say what off means, e.g. "Off: subtitles are kept"). Click the ✕ to put it back exactly where it was. Emptying a value box does the same. Off rows disappear once you save and open the tool again.
- **+ Add option** (under the rows) lists the options that fit the command's encoder and your PC, with a search box. **Show all options** also lists the others, grayed, with the reason (for example "AMD only, not detected"). Picking one adds it before `{output}` with a sensible starting value, marked **Changed**.
- Encoder lists say what each encoder makes and what runs it, e.g. "libx265 (H.265, CPU)" or "hevc_nvenc (H.265, NVIDIA)".
- Rows warn about conflicts: an option for another encoder (for example `-cq` with libx264), settings or filters on a track that is copied unchanged (`copy`), `-t` with `-to`, an option before `-i` that belongs to the new file, anything after the output file, and an output format that can't hold the codecs. Nothing is moved for you.
- **Test command** runs the command on a 1-second test clip the app makes (picture and stereo sound) and says "Works" or what went wrong. Your files are not touched.
- **Ctrl+Z** undoes the last change (typing in the command and row changes share one history); **Ctrl+Y** or **Ctrl+Shift+Z** redoes it. **Cancel** goes back to what was saved. **Esc** closes the editor too, and asks first if you changed something ("Discard your changes?").
- Lists only offer values FFmpeg accepts with the command's encoder (for example no 5.1 with MP3, no 44100 Hz with Opus, transparency only with VP9 or ProRes). A value that doesn't fit, already in a command, keeps its row with a warning.
- When a file is added, a custom command (or a card that changes `-ac`) that asks for more audio channels than the file has shows a warning on the file's row; you can still run it.
- A file without a track the command needs (for example a video tool and an audio-only file) is skipped with "This tool needs a video; this file is audio only." instead of failing.
- The command and notes boxes can be made taller by dragging their whole bottom edge.

**Tool cards from Shrink and other tools.** A preset card can have a **Description**: one optional line shown on the card (otherwise it says which tool it opens). **Edit…** on a preset card opens the same editor with the tool's full command for those settings (shown for a typical file). Change rows, the command or the **Output format** and **Save card**: the card stays a Shrink (or other tool) card and keeps your edits as *advanced changes* on top of the tool's own command. Changed rows are marked **Changed**; a change that replaces something the tool picks for each file (for example the audio bitrate it keeps at or below your file's) shows a warning. The card shows **+3 advanced changes**, and opening it shows the same note in the tool with **Run without advanced changes** (runs the tool's own command this time; the card keeps its changes until you remove them in Edit). A card with advanced changes asks "Only run commands you understand or trust" before its first run and again whenever its command changes; a card without them runs as before. Edits a card can't keep (moving options around, rewriting filter text, changing the input) are explained, with **Save as new custom tool**; the card itself is never changed into something else. **Open in Shrink** (or the card's tool) changes its normal settings.

- **Test 30 seconds:** runs 30 seconds of a file you choose into a temporary folder, then offers **Play the result**. Files over 2 minutes are tested from about a third of the way in (past intros and titles); shorter ones from the start. The result says where it started.
- **✦ Ask an AI…:** opens the same window, with your description filled in; **Copy request** copies a ready-made request for Claude or another AI assistant and changes nothing in the editor. The request explains `{input}`, the file type to end with (output.mp3) and the rules, with your description, notes and current command, and asks the AI to ask you first if anything is unclear. Paste the command it gives back into the Command box. If the command makes only sound and doesn't say its file type, the app sets it from the sound codec (MP3, M4A, WAV, FLAC or Opus) and lists that with its other changes; a type you chose yourself is never changed.

**Safety.** Before a command runs for the first time (and again whenever it changes) the app shows the full command with **"Only run commands you understand or trust"**. FFmpeg can only read and write files, but a command from someone else could still write somewhere unexpected. The app only ever runs `ffmpeg.exe`, never a command prompt. Imported tools always need confirming.

**When a tool fails,** the row shows a failure report: a plain reason where the app recognizes the error (for example "FFmpeg doesn't know one of the options in the command"), FFmpeg's last lines, **Show command**, **Show log** and **Copy failure report**, which copies everything an AI assistant needs to explain and fix it; your Windows user name in a path is replaced by `<you>`. (Built-in tools have the same button behind "Failed · Why?".)

**Sharing:** **Export…** saves a tool as a file; **Import** adds it on another PC (as a new tool, never over an existing one). **Delete** asks first and removes only the tool, never files it made. Tools are stored in `%APPDATA%\SpicySpleen\tools`.

Not supported yet: commands that write many files (like numbered pictures `frame_%04d.png`) or no file at all (`-f null -`).

---

## 12. Media Organizer (TV shows for Kodi, Plex and Jellyfin)

**For:** giving TV episodes the names and folders that Kodi, Plex and Jellyfin recognize, for example `Cowboy Bebop (1998)\Season 01\Cowboy Bebop - S01E01 - Asteroid Blues.mkv`. It is in the sidebar under **LIBRARY**. It is the only part of the app that uses the internet: it looks up episode titles on TMDB (the site Kodi itself uses) or, without a TMDB key, on TVmaze. Nothing on disk changes until you press **Rename**.

1. **Files:** drop a folder of episodes or single files (or **Choose folder…** / **Choose files…**). It takes the videos in the folder and one level of subfolders (such as "Season 2"), and subtitle files whose names start like a video travel with it. Files that look like a movie are left as they are. In Shrink, **Send to Media Organizer** on a finished batch sends the converted files here.
2. **Show:** pick the right show from the search results. The show whose name and year fit your files comes first and is outlined. Each card shows the year the show first aired and its number of episodes, and an orange **⚠** line when the show clearly doesn't fit your files (another year, or far more or fewer episodes than you have). Search again with another name, or **Search on TVmaze instead** (and **Search TMDB instead** to go back).
3. **Check & rename:** the list shows every file's new name before anything happens.
   - **Where the files go:** **Organize here** (show and season folders next to your files), **Choose folder…** (into your TV library folder; copied, not moved, when it is on another drive, and the originals stay), or **Rename only** (each file stays in its folder).
   - **Naming:** Recommended, Plex / Jellyfin / Emby, Compact, or **Write your own…**.
   - **Add Kodi IDs to folder names** (Kodi only, off by default): puts the show's TMDB number in the show folder's name, so Kodi always picks exactly that show.
   - **Episode numbering differs:** some shows (often anime) are numbered differently on DVD than when they were broadcast. Choose **Broadcast order (recommended)**, which media players look up by default, or **DVD order**, which keeps the DVD numbers; your media player then needs one setting (the Done step shows it).
   - Rows that need a look come first. Rows marked **! Check** need a look (use **Choose episode**, with **▶ Play** to watch the file); **✕ Blocked** rows can't be renamed (for example, a file with the new name already exists). Only ticked rows are renamed.
   - The line above the **Rename** button always counts the files: "153 videos found · 153 ready · 0 need a look". It turns orange when any file is left out, and the button then says "Rename 148 of 153 files". Click the orange line to see only the files left out (click again to see all).
4. **Done:** shows what was renamed or copied, and lists every file that was **not moved**, with the reason (left unticked, needs a look, a movie, or a problem found when the app checked the disk after the job). **Back to these N** opens Check & rename again with just those files. It also says what is left in the old folder (nothing is ever deleted). **Undo this job** puts everything back.

While the app reads your files, searches, or gets an episode list, a line says what it is doing (for example "Getting the episode list from TMDB… season 3 of 5"), and **Cancel** stops it.

**Rename history** (button at the bottom) lists the last 20 jobs (30 days at most), each with its own **Undo**; undo first checks that each file is still where the job left it. An undone job has **Rename again**: it opens Check & rename with that job's files, show, numbering choice, destination and naming, read from the files as they are now, and lists anything that changed since (a file gone, changed, or a subtitle missing). Its naming and destination are used for that job only. **Clear rename history** removes the undo records, never your videos.

**TMDB key:** TMDB needs a free key of your own; add it in **Settings → TMDB key (Media Organizer)**. Without one, Media Organizer uses TVmaze. The corner at the top right says which one is in use.

### Setting up Kodi for your choice of episode order

**DVD order or broadcast order?** Some shows, often anime, were split into seasons and numbered one way when they were broadcast on TV, and another way on DVD and Blu-ray. Most episode files follow the DVD order; Kodi's standard lookup (The Movie Database, TMDB) often follows the broadcast order, so it can show the wrong title and description, or no episode at all.

**If you chose Broadcast order:** nothing to set up. Kodi's standard information provider, **The Movie Database**, matches these names as they are.

**If you chose DVD order:** tell Kodi to use TVmaze with DVD order for that folder (once per folder):

1. In Kodi: **Videos → Files → Add videos… → Browse**, pick the folder that holds the show folders (for example `TV (DVD order)`), **OK**, then **OK** again.
2. **This directory contains:** TV shows.
3. **Choose information provider:** TVmaze (the first time, choose **Get more…** to install it).
4. Press **Settings** (in the same window) → **Preferred episode order** → **DVD** → **OK**. (Blu-ray works too.)
5. Leave **Selected folder contains a single TV show** unticked.
6. **OK**, and let Kodi scan.

Set this on that one folder only, not again on the show folders inside it. Keep DVD-order shows in their own folder, apart from shows in broadcast order. Already added the folder with another provider? Right-click it in **Videos → Files** → **Change content** and follow steps 2-6; say yes to refreshing.

---

## 13. Settings and About

**Settings** starts with a **Status** list: Ready or Not available for FFmpeg, NVIDIA, AMD and Intel. Below it, it shows which FFmpeg the app uses (version, location, GPL or LGPL build, missing parts: encoders, and the rubberband filter Voice effects need) with **Locate ffmpeg.exe…** and **Check again**, and the **Graphics cards (GPU)** test: a one-second test encode per graphics-card encoder (NVIDIA, AMD, Intel). Only encoders that pass are offered in Shrink. **Re-test** runs it again (for example after a driver update). If it says *NVIDIA driver too old*, the lines below it say what helps: a newer driver, or FFmpeg 8.1.1 with its download button. **TMDB key (Media Organizer)** holds your TMDB key (shown masked) with **Test** and **Remove**. **Inspect → Always save Inspect reports** (off by default) saves every Inspect report without pressing Save report.

**About** shows the version, the licenses (the app's GNU GPL v3, FFmpeg's, and third-party software), the episode data credits (TMDB and TVmaze), trademarks, and a link to support Spicy Spleen.

---

## 14. Troubleshooting

- **"This FFmpeg can't read animated WebP."** Your file is fine. FFmpeg 8.1.1, the version we recommend, can't read this one kind of file. See "First start" above.
- **"NVIDIA driver too old."** Your FFmpeg needs a newer driver than you have. Settings reads the number from FFmpeg's own message and says what helps:
  - "Update your NVIDIA driver, then press Re-test." (on the **FFmpeg found** page: "…press Re-test in Settings."): a driver your card can get.
  - "This FFmpeg needs NVIDIA driver 610 or newer. GTX 900 and 10 cards can't get it. FFmpeg 8.1.1 works with them.": press **Download FFmpeg 8.1.1**, unzip it and choose it with **Locate ffmpeg.exe…**. With a newer card you can also update the driver.
- **"FFmpeg not found."** See "First start" above. The pill at the top right opens the setup.
- **A tool says a part of FFmpeg is missing.** Your build lacks an encoder (often a smaller "essentials" or LGPL build). Download a "full" build and locate its ffmpeg.exe.
- **The GPU choice is gray in Shrink.** The hardware test didn't pass for your card, or your FFmpeg build lacks that encoder. The line says why in a few words; Settings shows the full reason.
- **A file was skipped.** Its output already exists (the app never overwrites), or the row says why (for example "no text subtitles").
- **Picture subtitles were left out.** MP4 can't hold Blu-ray/DVD picture subtitles. Choose Subtitles "Keep all as-is" (saves MKV) or File type MKV.
- **The app won't start: Windows protected your PC.** More info → Run anyway, but only if the file came from the app's GitHub page (the app is not code-signed).
- **Not enough space.** The app stops before starting when a drive has under 500 MB free. Free some space or choose another Save to folder.
- **One of my own tools failed.** The row shows the reason and FFmpeg's last lines. **Copy failure report** copies everything an AI assistant needs; paste it with your question. Typos in option names and filters are the usual cause.
- **Something else failed.** Open the row menu → **Show log**. The last lines usually say why. You can paste the log, this guide and an Inspect report into an AI assistant.

---

## About this app

Spicy Spleen Media Toolkit is free software under the GNU General Public License v3 or later. The Spicy Spleen name, the Spicy Spleen mascot and the logo are © Spicy Spleen, all rights reserved; modified versions must use their own name and artwork. The app uses FFmpeg, which you download yourself; FFmpeg is a trademark of Fabrice Bellard. Stream Deck and Elgato are trademarks of Corsair Memory, Inc.; YouTube is a trademark of Google LLC; this app is not made or endorsed by them.
