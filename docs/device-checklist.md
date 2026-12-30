# Device checklist

Run these checks on real devices using the [production services](setup.md). For release
testing, cover Safari on iPhone and Chrome on Android. Keep your notes private and include
the browser, OS, test step and observed behavior when reporting a problem. Remove library
titles, personal recordings, private URLs and device identifiers from public reports.

## Before you start

- Readhouse built from the commit under test and running (`mise run build`, then `./start.sh`),
  with Qwen3-TTS running and Settings showing **Connected**.
- Served over HTTPS (`tailscale serve`, see the README), since offline chapters, the installed
  app and some lock-screen features need it. Do the **Plain http** section separately.
- A real EPUB with several chapters (a Project Gutenberg download is fine) and an AO3 download.
- Headphones (wired or Bluetooth).

## First run

1. Open the address in Safari / Chrome. The library shows; the type is comfortable to read.
2. **Add a book** with the EPUB. Check the chapter heading, bookmark and opening text.
3. Tap **Play**. The first passage starts within a few seconds (Qwen3-TTS is generating it) and
   the sentence being read is in reverse ink. *iPhone: the very first tap must start sound; if
   nothing plays, that is a bug.*
4. Let it read through at least three passages. There is no gap longer than a moment between
   passages (the next ones are prepared ahead).
5. Tap a paragraph further down. Reading jumps there.

## Import, voice and playback

1. **Big books from the phone.** Add an EPUB larger than 512 KiB, with front matter and
   multiple chapters. It opens at the story. The front matter remains in Contents.
2. **Fanfic dialogue.** In the AO3 download, play a stretch of short dialogue lines. Several
   lines are highlighted and read together as one passage; AO3's "See the end of the chapter
   for more notes" isn't read; a web address is read as "a link".
3. **Passage length** (Settings > Voice). Try short (about 60) and long (about 500): short
   starts sooner and pauses more between passages, long sounds smoother. Save, go back to the
   book, play: the change applies.
4. **Preparing audio** (Settings > Playback). With *Prepare ahead* 1 and *Before playing*
   0, then *Prepare ahead* 5 and *Before playing* 2: the second waits longer at the start but
   doesn't stop between passages.
5. **Hear this voice** (Settings > Voice, pick a voice). The sample plays from the phone's
   speaker on the first tap. *iPhone: if nothing plays, that is a bug.* The book pauses.
6. **Voice** (Settings). Preview a built-in voice with reading directions. Choose a reference
   voice and check that the directions disappear. Save, reload and play both models in turn.
7. **Text size** (Settings > Reading): Tiny to Extra large resizes everything, the book
   text and drop cap included; nothing runs off the screen at Extra large.
8. **Make the audiobook** in Contents. Watch progress as audio is generated. You can
   close the phone meanwhile. When done it says what it was prepared with. Then switch Qwen3-TTS
   off or change the voice in Settings. The book still plays in the voice it was
   prepared with. *Forget* returns it to the current settings.
9. **Covers.** Check books with and without cover art. The fallback cover and the record
   remain legible in all three themes.
10. **Player.** Check the current place, speed control and timer. At 0.5× and 2× the voice
    stays understandable. The Play button remains accessible on a long page.
11. **Removing a book** asks in a sheet from below; *Keep it* is the safe answer. **Saving a
   chapter** for offline shows a rule filling under its row, then a dark notice when done.

## Desktop, long books and accessibility

1. **Keyboard on a computer** (Safari and Chrome, or a tablet with a keyboard). In a book,
   Space plays and pauses, the left and right arrows move by passage. Click *Next passage*
   with the mouse, then press Space: it plays (it doesn't skip again). With the speed or sleep
   sheet open, the keys do nothing to playback.
2. **Make the audiobook** in Contents. The button fits on one
   line in the computer's sidebar; while it works it says *Making the audiobook*, then
   *Audiobook made with...* with *Make it again* and *Forget*. Settings says *Reading style*, *Qwen3-TTS* and *Stop preparing audio*.
3. **Long chapters over mobile data.** With Wi-Fi off, open Readhouse over Tailscale and go to
   a chapter of 10,000+ words. It opens
   within a second or two and scrolls smoothly; pages and data are now sent compressed.
4. **Screen readers find the book text.** With VoiceOver (iPhone, and on the Mac with
   Cmd+F5 in Safari) or TalkBack, open a book and use the landmarks rotor / "main" navigation:
   it lands on the chapter text (the reader had no main region before). Then step through the
   player: every button says its name, and Play / Pause is announced.
5. **Reduce Motion while listening.** Turn on Reduce Motion, play a book and let it read on:
   the page jumps to each new passage instead of gliding.
6. **Long chapter names in Contents.** Check a heading that wraps over multiple lines.
   The word count stays beside the last line and the active chapter is visible in the sidebar.
7. **Opening paragraphs.** Try a chapter beginning with a number, a quotation and an ordinary
   letter. Make sure the opening text is legible and no lines overlap.
8. **Shelf on the computer.** A long title that wraps over two lines still has its dotted leader
   running straight on from the author.
9. **Find in the book.** Open Contents or press `/` on the computer. Look up a word
   that occurs in several chapters. Check matching words and the result count. Open a result
   during playback. The reader should pause at that paragraph and Play should continue there.
   VoiceOver or TalkBack should announce the count.
10. **Extra large text and the player.** Make sure all player controls and the current
    position fit at the largest text setting.

## Progress and navigation

1. **Book progress.** Start near the first chapter and check that the percentage grows as
   you listen. Turn **Show how far into the book I am** off in Settings. The progress line
   disappears when you return to the book and stays hidden after a reload. Turn it back on.
2. **Contents.** Open Contents on a phone. The keyboard stays down until you select the
   search field. After opening a search result, open Contents again and check that the
   chapter list is visible and the search is clear. On desktop, `/` focuses the search field.

## Lock screen and background

1. While playing, lock the phone. Playback continues across passages for at least two minutes.
2. The lock screen shows the book and chapter, with play/pause, next and previous. Each works.
3. Pause from the lock screen, wait a minute, resume. It continues from the same passage.
4. Unlock: the page shows the passage now being read.
5. Set the **Sleep timer** to *End of chapter*, lock the phone, and let it reach the chapter's
   end (pick a short chapter). It stops there, and resumes from the next chapter on Play.

## Audio routes and interruptions

1. With headphones in, play, then unplug them (or turn Bluetooth off). Playback pauses; it does
   not continue out of the speaker.
2. During playback, receive a call or start a voice memo / another app's audio. Readhouse pauses
   and Play resumes it afterwards.
3. Change the speed (1x, 1.25x, ...). The voice speeds up without a pitch change.

## Offline

1. Open **Contents** and save the current chapter for offline listening. It shows as saved.
2. Turn on airplane mode. Reload the page: the book still opens.
3. Play the saved chapter. It plays all the way through without errors.
4. Move to a chapter that isn't saved. The player explains that it needs a connection, rather
   than failing silently.
5. Turn airplane mode off. Playing an unsaved chapter works again without reloading.
6. **Settings > Offline listening** shows the space used; removing the copies frees it.

## Installed app

1. **Add to Home Screen** (iPhone: Share > Add to Home Screen; Android: install prompt or menu).
   The icon and name are right, and it opens without browser bars.
2. *iPhone:* check `ffmpeg -version` on the reader machine. Start a fresh, unprepared
   book in the installed app. Lock the screen after the first sentence. Listen beyond
   the configured buffer and through a chapter boundary. Check for new speech requests
   in the server log while locked. Repeat with another app in front. Repeat all
   **Lock screen and background** steps here and in an ordinary Safari tab.
3. *iPhone:* scroll under the chapter heading in portrait and landscape. No words
   should reappear above the header near the Dynamic Island. Enter and exit fullscreen
   during playback. The passage and scroll position should stay in place.
4. *Android:* share an EPUB or .txt file from Files (or a downloads app) to Readhouse. The
   library offers it in **Add a book**; nothing is added until you tap.
5. *Android:* share a web link to Readhouse. It explains that it can't open web links.

## Accessibility

1. Set the phone's text size to the largest (iPhone: Settings > Display & Brightness > Text
   Size, and Accessibility > Larger Text; Android: Settings > Display > Font size). Library,
   reader, player and Settings all grow; nothing overlaps or runs off the screen.
2. Turn on VoiceOver / TalkBack. Every button is announced by name (Play, Pause, Contents,
   Settings, Remove ...), and the player announces what is happening.
3. Turn on Reduce Motion. Nothing slides or animates.
4. Switch Light, Sepia and Dark in Settings. Each is readable everywhere, including the band.

## AO3

1. Import an AO3 EPUB, then paste a chapter from the site. Title, author and
   chapters come through; the AO3 notes and summary don't get read as the story.

## Passcode

1. With `ACCESS_PASSCODE` set, open Readhouse on a phone that hasn't unlocked it. It asks for the
   passcode; a wrong one is refused; the right one opens the library and stays unlocked after
   closing the browser.

## Plain http (home network)

1. Open `http://<computer-ip>:3000`. Reading and listening work. Settings explains that offline
   chapters need HTTPS instead of showing broken controls.
