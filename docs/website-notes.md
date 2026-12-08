# ChargePool website

The homepage at `/` follows an example payment from the driver to the charging partners. A hand-drawn EV and charging station introduce the example. `/demo/` opens the working dashboard.

| Diagram | What to look for |
| --- | --- |
| Deposit | The plug moves and 600 credits move from the driver to the contract that holds the deposit. |
| Bill check | The battery fills as the electricity and service charges add up to 420 credits. The driver can dispute the meter reading. |
| Payment and refund | A split path and colored bar separate the 420-credit bill from the 180-credit refund. |
| Receipt check | The scan moves across the receipt. Changing 6 kWh to 7 kWh makes the edited receipt fail. |

## Editing

- Update all diagram labels, values and copy in `index.html`. The diagrams use HTML and CSS, with no text baked into images.
- The four animated diagram icons are in `src/story-accents.css`. They share the existing per-chapter scroll progress.
- Update the shared paper and forest palette and Georgia typeface in `src/site-tokens.css`. Open `docs/style-tile.html` to inspect the visual system.
- Update the four scroll distances in `src/story-timeline.js`. They total 240 small-viewport-height units on desktop and 184 on mobile. Progress is reversible within each diagram.
- The story becomes regular stacked content if JavaScript is disabled, the viewport is short or reduced motion is enabled.

## Illustration

Higgsfield Cinematic Studio 2.5 generated a landscape ink and watercolor illustration of a sage EV plugged into a forest-green charging station, with gold sparks and warm ivory paper. Job `6a3ac71f-5f53-4112-bee9-5b6f86680b8d` used two free credits. The original is `docs/media/ev-charge-doodle-master.png`. The hero uses the cropped 1120 × 528 WebP at `src/assets/ev-charge-doodle.webp` (32,658 bytes). It shows the full car, plug and charger at every width. The story adds native CSS motion and requires no video, frame sequence or external player.

## Local verification

- Production build includes the hero illustration, homepage and demo.
- Chromium checks cover desktop, tablet, 390 px and 320 px mobile, short landscape, reverse scrolling, reduced motion, keyboard navigation, and a JavaScript-disabled view.
- The demo link opens the existing local application. Physical devices and public hosting were outside this check.
