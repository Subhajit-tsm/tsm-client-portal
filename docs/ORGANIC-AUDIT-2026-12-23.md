# Organic section audit, 23 December 2026

Prepared by Sam

Checked: the saved numbers, the code that adds them up, a read-only run against Meta for all 219 pages and accounts, and the page on 10 screen sizes.

## What was wrong with the views

| Found | Now | Why it matters |
|---|---|---|
| **Ads were counted as organic.** Meta's view totals include ads. Over 10 days one Page showed about 37 lakh views, while its only new post had 490 | Views and interactions are shown without ads, with "Ads added ... more" below | The organic page was mostly showing ad results |
| **Changes compared unequal periods.** A few old rows from 2024 made every range look complete, so 13 saved days were compared with a full or empty period | Saved days are counted. A short period says "13 of 30 days saved" and shows no change | "Views went up" could not be trusted |
| **The newest day always looked like a drop.** Meta's day ends about 1:30 pm in India; the sync read it at midnight and noon | A third sync at 3:45 pm, and a striped last bar until the day is complete | On 22 December the saved number was about a third lower than a usual day |
| The headline, cards and graph were added up separately | All use the same saved days | They can no longer disagree |
| The graph started at the first saved day, not at the chosen date | It covers the chosen dates, with gaps where nothing was saved | The graph did not match the filter |
| No exact increase anywhere | "1,076 views without ads, 178 fewer than the previous 30 days", and each bar says how it differs from the one before | This is the first question in a meeting |

**Posts will still not add up to the top number, and that is correct.** A post counts everything since it was published. The top number counts everything seen in the chosen dates, including older posts and stories. The page now explains this.

## Posts

| Before | After | Why |
|---|---|---|
| A list with captions only | Picture boxes: three beside each other, two on a phone | Looks like Instagram, easy to recognise a post |
| Picture only when hovering, never on a phone or iPad | Picture always visible | Works by touch |
| Views, reach and interactions | Also likes, comments, shares and saves on every box | Everything at a glance |

Meta replaced "impressions" with "views", so they are one number.

## Checked against Meta (nothing was saved)

- The ad part was available for every Instagram account and every Page-day read. On 2 of 861 Page-days it was slightly above Meta's own total; there the organic number is set to 0.
- 1,494 of 1,498 recent posts have a picture, and a website may show them.
- Meta's picture addresses work for about 4 days. The sync renews the last 30 days of posts. Older posts show Instagram's or Facebook's own preview, which works for public posts only.

## Limits

- Reach and Facebook interactions still include ads: Meta gives no number that can be subtracted.
- Facebook post views can include views from boosting that post.
- Instagram gives views one day at a time, so days that were never read stay missing until they are fetched.
