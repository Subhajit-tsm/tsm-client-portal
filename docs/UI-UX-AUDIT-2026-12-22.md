# Portal design and usability audit, 22 Dec 2026

Prepared by Subhajit

**The old version was not ready for phones or iPads.** On a phone nobody could change the dates, and on some iPads the whole menu disappeared. Both are fixed in this branch, with everything else listed here unless marked otherwise.

## How it was tested

- 15 screens on 9 sizes: phones at 360, 390 and 430 px, a phone held sideways, iPads at 768, 820, 1024 and 1180 px, and a desktop.
- Four reviewers, each checked by a second one who tried to prove them wrong: phone, iPad, staff screens, and plain language with accessibility.
- A second round on the finished version: four new reviewers, again each checked by another. Everything they confirmed about the portal is fixed.
- 73 automatic checks with real taps on 10 sizes (`npm run test:ui`).
- 13 checks of the signed-in portal against a made-up server with invented people (`npm run test:signed-in`): who sees what, two logins in one browser, weak Wi-Fi, password links.

Both run on every pull request.

**Not tried yet:** a real iPhone or iPad, and a real login with live data. The tests use Chrome's phone and iPad mode.

## What was broken

| Before | After | Why it matters |
|---|---|---|
| Date picker opened above the top of the phone screen | Opens as a sheet at the bottom | Clients could not change the dates at all |
| The whole menu vanished with "Reduce Motion" on (iPad, laptop) | The menu always shows | No way to reach Social or Settings |
| iPad menu was icons only, with blank buttons that switched account | Every icon has a name, blank buttons removed | A touch screen has no hover text |
| One tap on a door icon signed you out | It asks first | A slip in a meeting ended the session |
| Bell said "Nothing needs attention" with 4 days of money left | Low money shows on the first screen and in the bell | Ads stop without warning |
| Leads and chats added into one "Results" number | The main result leads, the others are listed beside it | The mixed cost matched neither |
| Dates jumped back to 30 days on another account or page | One date choice for the whole visit | Two numbers side by side covered different dates |
| Number on the graph vanished when the finger lifted | It stays until the next tap | Touch users could not read a day |
| Email box cut off at 360 px | Fits the screen | Text was unreadable |
| Posts table hid Reach and Interactions on phones | One card per post | Half the numbers were invisible |
| Every tap redrew the page and lost your place | Scroll position and focus stay | The page jumped to the top |
| Two client logins in one browser could show the first one's numbers | The page restarts clean for each person | One client could have seen another's data |
| Weak Wi-Fi threw people back to the sign-in page | They stay signed in | Common when an iPad wakes up |
| "Forgot password" never asked for a new password | It does, and expired links say so | Clients could not set their own password |
| Small grey text too faint | Darker, and larger where it explains a number | Hard to read on a shared screen |

## Easier to understand

| Before | After |
|---|---|
| Four numbers to put together yourself | One sentence first: "You spent ₹1,44,029 and got 219 leads and 561 chats. That is about as many leads as in the previous 30 days." |
| "12%" | "12%, was 190" |
| "Results campaigns", "Spend ÷ results", "CTR", "Organic" | Plain words: "Money spent on ads", "Cost per lead", "Link clicks", "Social" |
| 30 figures for five campaigns | Three for each: spent, result, cost of each |
| Instagram totals from 12 days shown as 30 | "Instagram: 12 of 30 days saved" |
| Nothing said where the numbers end | "Complete up to yesterday" on every page. Today can no longer be picked |

## New for meetings and monthly reviews

- **Client view:** a button on each client's page shows exactly what the client sees, without the staff menu or other clients' names.
- **Month by month:** six months of spend, results and cost in one table.
- **Print or PDF:** a one-client report without buttons or menus.
- **Meta Ads list:** spend, result, cost and change for each client, biggest spender first.
- **Update data:** the page shows the new numbers when they arrive, instead of leaving you to reload.

## What already worked well

Indian number format, colours that never carry meaning alone, helpful messages when there is no data, and a proper dialog for inviting people.

## Kept on purpose

- **"Deferred Settlement"** for accounts paid by card. Two reviewers found it confusing and suggest "Paid by card". It was an owner choice, so it needs an owner decision. It is one line: `CARD_TERM` in `src/app.ts`.
- **Glass style and green colours.** They are the chosen brand look.

## Still open

- Post previews on touch screens. On an iPad a post opens in a new tab.
- Emailed alerts. The switches for them did nothing, so they were removed until alerts exist.
- Monthly notes from TSM and a target for each client.
