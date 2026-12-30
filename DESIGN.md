# Readhouse

## Frontispiece

Readhouse is a private reading room with a record collection. A reader should be able to open
a book, listen, and return to the same line with one hand. The approved Library is the visual
reference. Borrow the hierarchy of a printed title page for books and the physical cues of a
record for playback. Leave the largest uninterrupted area for the reader’s text.

## Paper and ink

| Role | Ivory | Dark | Sepia |
| --- | --- | --- | --- |
| Paper | `#fbf7ec` | `#1b2232` | `#efe5d0` |
| Ink, rules and primary action | `#22355a` | `#e6dfcf` | `#4a2f1b` |
| Secondary text | `#3d5277` | `#c4bcaa` | `#654530` |
| Fine separators | `#c1bfb6` | `#3c465c` | `#d3c09d` |
| Bookmark and current place | `#a23a29` | `#f3a18c` | `#a23a29` |

Use one continuous sheet of paper. A double rule separates major sections. Single hairlines and
dotted leaders connect titles, authors and progress. Reserve oxblood for the book in hand, its
ribbon, monogram and record label. Pair a change of colour with a word, shape or icon. Use the
theme’s danger colour and explicit language for destructive actions and errors.

## Type and space

- Set titles, names and prose in self-hosted **EB Garamond**. Use weight 550, tight leading
  and `-0.035em` tracking for display titles. The Library title scales from 2 to 2.875rem.
  Use italic Garamond for bylines and section headings.
- Set controls and figures in **Red Hat Display**. Use weight 600 for actions, sentence case
  for labels and tabular numerals for changing values. Reserve spaced capitals for a short
  status such as “Now playing”.
- At the default size, use 20px text with 1.6 line height for prose, 18px controls, 16px
  secondary information and 15px spaced capitals. Respect the device text size. Let long titles
  wrap and keep names, chapter numbers and actions legible.
- Use the 4px spacing scale. Allow 5vw for outer margins, bounded by 1 and 3rem. Keep the
  reading column near 36rem. Start with one column. At 64rem, use the extra width for a shelf
  or contents alongside the book. Keep touch targets at least 44px square and clear safe areas.

## The cardinal and the record

- Use the supplied [cardinal engraving](static/frontispiece.png) intact. Multiply it into the
  paper, or reverse it in ivory on dark paper. Keep the silhouette and the white cuts visible.
  The empty Library uses the bird alone.
- The featured book has a square sleeve. Keep the complete cover in focus and fill the
  exposed sides with a blurred copy of the same artwork. For
  books without artwork, centre the cardinal inside a double rule with an italic red R at the
  upper left. The disc is one sleeve tall and 59% exposed at rest.
- Use depth only for physical objects and overlays. The grooves, reflected light and round
  label belong to the record. Keep buttons and rows square-edged. Use a filled primary action
  alongside a ruled alternative when reading and listening are both available.
- Each book appears once. Keep the current place visible. When the main Library controls
  scroll away, offer the compact player without covering the last item.
- Use the same vinyl and oxblood label for the Reader’s Play button. Turn the grooves 120°
  on play and back on pause, keeping the symbol upright. Skip the turn with reduced motion.
- On phones, let the chapter title take the cardinal’s place between Library and Contents
  as the heading scrolls away. On desktop, keep the cardinal and contents in the sidebar.
  Tint the saved passage when paused and reverse the ink while reading aloud.
- Scroll only the chapter between the header and player. Keep the phone’s safe area
  clear of text. In fullscreen, keep a quiet footer with playback, title and exit.

## Motion and interaction

Playback drives the signature movement. On Listen the disc slides out 11% of its diameter and
the label turns 120° over 480ms. Pause reverses it. Use the shared ease-out curve, 120ms for
press feedback and 220ms for changes of emphasis. Keep the type and controls still as audio
advances. With reduced motion, update the state immediately and jump directly to the text.

Prefer inline feedback. A sheet handles one task and closes by a labelled control, Escape or
the backdrop. Keep focus visible, start destructive confirmations on the safe option and make
recovery possible after a failed request.

## Settings

- Start with a live reading sample beside the cardinal. Use the Reader’s type and line
  height so changing paper or text size shows exactly what the choice will do.
- Show each theme as a small book printed in its own ink on its own paper. Mark the chosen
  book with a double outline and bolder label. Let it lift 4px on hover when motion is
  welcome. Show type sizes as five progressively larger samples with the size named above.
- Use a short index on phones. At 64rem, put Reading and Playback in the left column and
  Voice and Qwen3-TTS in the right. Dotted leaders connect italic headings to “This device”
  or “All devices”.
- Apply local choices immediately. Place voice preview beside the selector and save feedback
  beside Save voice. Keep advanced controls folded until needed. Preserve edits on retry.

## Add a book

- Use a title-page heading and double rule for the import sheet. Open it from the bottom
  on a phone and centre it from 48rem. Ease it up 24px over 220ms. Skip the slide when
  reduced motion is on.
- Keep both import methods visible. Make the illustrated shelf, file types and chevron one
  file picker. A shared file needs a deliberate tap before it joins the library.
- Put the title and story on one ruled manuscript page. Remove the writing lines once text
  arrives. Keep the word count and Add button in the footer while the fields scroll.
- Show upload errors at the file picker and paste errors by Add. Keep the draft through
  retries and dismissal on the same Library page.

## Contents

- Keep Find above the chapter list in the phone sheet and desktop sidebar. Centre the
  current chapter when the list opens. Mark it with the Reader’s ribbon, a paper tint and
  heavier type. Keep the reading page still.
- Set the chapter count in italic type. Align Offline with the download arrows and connect
  chapter titles to word counts with dotted leaders. At narrow widths, stack the count under
  the title. Leave the whole-book action below a double rule with its small record.
- Let search results scroll in the same space. Underline the matching words and restore the
  reader’s place when the query clears. Show the cardinal when there are no matches.
- Keep retry actions inside the open sheet. Use the Add a book sheet’s entrance and
  reduced-motion behavior. Escape closes it and the slash key opens Find.

## Unlock

- Use the Library’s square cardinal sleeve above the Readhouse wordmark. Put the passcode
  below a double rule on a phone and alongside the artwork on a wide screen. When the
  keyboard leaves little height, keep the field, action and feedback together.
- Keep Show and Hide beside the label. Give the progress message full contrast while the
  record slides out. With reduced motion, the message alone shows that Readhouse is working.
- Clear a rejected passcode and return focus to the field. Keep the entry masked if the
  connection fails. Return to the requested page after unlocking.
- Locking stops playback. Keep titles, listening controls and library notices off this screen.

## Missing books and errors

- Centre the cardinal on its stack of books above the message. Keep a gap in the shelf
  and let one book settle against its neighbour once. With reduced motion, show the
  resting position immediately. On a short screen with the player open, omit the artwork.
- Distinguish a missing book from a broken page link. Give both a clear route back to
  the shelf. Keep technical error details out of the message.
- For a temporary loading failure, make Try again the main action. Keep playback available
  and keyboard focus on the retry button if loading fails again. Omit the link back to
  the shelf when the shelf itself failed to open.

## Reading speed

- Keep the record on the Play button. Use a plain italic line under the sheet’s double
  rule to introduce listening times for one hour of audio.
- Lay out all nine speeds in three columns with fine rules. Set the rounded minutes
  below each speed and mark the current choice with the ribbon and paper tint. On very
  short screens, omit the example and times to keep every choice within reach.
- Open with focus on the saved speed. Arrow keys move focus, Enter or Space selects
  and Escape cancels. A tap changes playback and closes the sheet in one step.

## Sleep timer

- Put the five minute choices on one ruled line. Keep End of chapter on its own line
  with the open book. A single tap sets the timer and returns to the reader.
- Give the running timer a ribbon and a paper tint. Place Turn off next to the remaining
  minutes and local pause time, or the chapter end notice. Keep the countdown and
  controls visible when there is too little height for the clock time.
- Leave playback alone on dismissal. When time runs out, close the sheet and return
  focus to the playback controls.

## Removing a book or offline copies

- Start with a question in Garamond and a double rule. Say what will be removed
  and where, before showing a title that might take several lines. Removing a book
  affects every device. Removing offline copies affects only the current device.
- Set the book title and italic byline beside a ribbon. Allow long names to wrap.
  Scroll the message independently of the actions and reopen at the warning.
- Focus the safe answer first. Name the destructive action explicitly and use the
  danger colour. Escape and a tap outside the sheet both keep the book or copies.

## Compact player

- Use a ribbon, the book title and an italic chapter name to mark the reader’s
  place. Tap either line to return to the book. Keep Play or Pause separate.
- Meet the bottom edge on phones. On wider screens, centre the player at the
  reading measure and carry the double rule around it. Leave room above it for
  notices and keep the last action on the page reachable.
- Bring the player up 1rem on entry. Show it in place with reduced motion.

## Reference

The opt-in [reference page](src/routes/reference/+page.svelte) at `/reference`
uses the same tokens and controls as the app. Use its index to compare type, colour,
spacing and control states on each paper. The sleeve in Ornament lets you check
playing and paused states without starting audio.

## Applying the style

Use [the CSS tokens](src/lib/design/tokens.css) and [shared controls](src/lib/ui/) as the
implementation source. Review one screen at a time with matched before and after captures.
Check all three papers, compact phones, desktop, large text, long names, keyboard navigation,
reduced motion, loading, errors and recovery. Verify that other screens retain their layout.
