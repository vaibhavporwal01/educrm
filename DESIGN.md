# EduCRM design rules
Targets: `design/desk-reference.html` for the desk and `design/tables-reference.html` for every table screen (5 screens, use its nav), and `design/screens-reference.html` for register browser, pipeline, walk-in, break-in test, public enquiry, student phone and access receipt. Ignore its white Reference bar. Analytics: `design/analytics-reference.html`. Match them. Click "Leave office" in it to see the locked state.
Studied for structure only: Attio (record page with details panel), Plain (queue of who is waiting), Intercom (list, conversation, details). Do not copy their branding.

## Idea
It is an office tool used 8 hours a day. The one bold thing is the **office strip** at the top: green when student data is open, red when the desk is shut. Everything else stays quiet.

## Tokens
| Name | Hex | Use |
|---|---|---|
| canvas | #F2F5F3 | nav and page background |
| paper | #FFFFFF | working panes |
| ink | #16201C | text |
| soft | #58645E | secondary text |
| line | #DCE3DF | 1px dividers |
| control line | #C4CEC9 | input and button borders |
| green | #17594A | office strip, primary button, outbound messages, sealed numbers |
| wash | #E5EFEA | selected row, sealed chip |
| amber | #8F5200 | due soon |
| red | #AE2A1F | late, blocked. Nothing else is red |

Why green: it says open and safe, red says shut, so colour alone tells staff whether data is exposed. White on this green is about 8:1 contrast, easy on the eyes for a full shift.
Do not theme it on a red brand colour: red means late or blocked in this app.

Type: IBM Plex Sans, with IBM Plex Sans Devanagari for Hindi messages. Weights 400, 500, 600. Sizes 13, 14 (base), 16, 28. Tabular figures for times and counts. Load with next/font.
Spacing: 4, 8, 16, 24. Controls 32px high, 4px radius. Panes have no radius and no shadow.
Icons: lucide, 16px, 1.75 stroke, one colour. No coloured brand icons for channels.

## Logo
Files are in `brand/`. Don't redraw or recolour them. The three dots in the E are a hidden number.
- `logo.svg` in the nav at 24px high, and in the README. `logo-white.svg` on green: login page. `mark.svg` when the nav is collapsed and as the SVG favicon.
- `favicon.ico`, `apple-icon.png`, `icon-192.png`, `icon-512.png` for browser and home screen. `og.png` for link previews.
- `northfield-mark.svg` on the public enquiry page, student phone and access receipt. Those pages belong to the college, so EduCRM's logo appears there only as small "Runs on EduCRM" footer text.
- Page titles: "My desk, EduCRM". Never put student names in the page title.
- Don't use any outside company or event logos in the app. Channels are shown by name and a neutral icon, not brand logos.

## Layout
- Panes split by 1px lines. No card grids. Text is left aligned.
- Desk: nav 196 | queue 304 | timeline | details 288. Under 1180px hide details behind a button. Under 760px show one pane at a time.
- Lists use rows with dividers, 44 to 64px high.
- Tables: one shared component. Header row 36px on canvas, 13px medium, sticky. Body rows 44px with 1px dividers, no zebra, no outer border. First column is the name in medium weight and opens the record. Text left, numbers right with tabular figures. One line per cell, truncate with a title. Sortable headers show direction and set `aria-sort`. Stage uses the 5-step mark plus its name. Late is red text, due soon is amber text, no coloured pills.
- Order on every table page: title and main action, saved views, filters, table, count and paging.
- Under 1024px the table scrolls sideways with the first column pinned. Under 760px show each row as name, stage, reply due.
- Use real `<table>` markup. Filters with no match say "No students match. Clear filters."
- Manager page: one funnel drawn as horizontal bars with counts, one table of counsellors, one list of alerts. No row of four KPI cards.

## Never
Gradients, glows, glass, drop shadows on panes, purple or blue SaaS accents, emoji, sparkle icons, "AI-powered" badges, ALL CAPS labels, small label above every heading, middle dots or arrows in text, em dashes, pill-shaped everything, entrance animations, hover lift, fake charts, lorem ipsum, stock avatars.

## Copy
Sentence case, plain verbs, short. Name what happens: "Send on WhatsApp", not "Submit". Errors say what happened and what to do. Empty states say the next action ("No one is waiting. New enquiries appear here.").
AI output is called what it is: "Draft reply", "Summary". Say it came from the timeline and needs a check.

## Every screen needs
Loading (static row placeholders), empty, error, keyboard focus, and 4.5:1 text contrast. Respect reduced motion. Only motion: a new timeline item gets a 1s wash background.
