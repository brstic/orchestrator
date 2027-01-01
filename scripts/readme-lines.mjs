/**
 * What the scripted employees say in the README's pictures (`dev-office.ts --lines scripts/readme-lines.mjs`, seeded by
 * `readme-scene.mjs`). The words are written here; that they reach each other, wake each other and answer is the office's own.
 */
const comment = (task, o) => `mcp comment_on_task ${JSON.stringify({ task, ...o })}`;

/** A session is sent on with its open task when it stops: what it did meanwhile, each line once. */
let nudges = 0;
const MEANWHILE = ['While Luka reads it, I wrote the tests for the amounts: whole cents, no rounding.', 'The tests for the amounts pass.', 'The branch is ready for the review.'];

const LINES = [
  [/still in progress and you stopped/, null, () => `sleep 12000; say ${MEANWHILE[Math.min(nudges++, MEANWHILE.length - 1)]}`],
  [/Take card payments at checkout[\s\S]*marked paid once/, 'Kira', (t) =>
    `progress endpoint on its branch, settling the details with Luka; write payments.ts endpoint; commit payments endpoint; ${comment(t, { text: '@Luka the payments endpoint is on my branch: POST /api/payments takes the order id and returns a client secret. Amounts are in cents. Is that enough for your form?', to: ['Luka'] })}; say The payments endpoint is on my branch. I asked Luka whether it is enough for the form.`],
  [/POST \/api\/payments takes the order id/, 'Luka', (t) =>
    comment(t, { text: '@Kira yes, with one addition: put the decline reason in the error body, so the form can say what to fix instead of "payment failed".', to: ['Kira'] })],
  [/put the decline reason in the error body/, 'Kira', (t) =>
    `write decline.ts reasons; commit decline reasons; ${comment(t, { text: '@Luka added: a declined card answers 402 with a reason and the field it concerns, with a test for each. @Nina when you review this, please try a double click on Pay first.', to: ['Luka', 'Nina'] })}; say Luka needed the decline reason in the error body. It is in, with a test for each.`],
  [/try a double click on Pay/, 'Nina', (t) => comment(t, { text: '@Kira noted. I will send two requests at once and expect one charge.', to: ['Kira'], fyi: true })],
  [/try a double click on Pay/, 'Luka', () => 'say The form shows the reason next to the field now.'],
  [/Where are we with checkout/, 'Kira', () =>
    'say The payments endpoint is done and on my branch. Two things happened since you last looked:\n\n- **Luka** asked for the decline reason in the error body, so the form can say what to fix. Added, with a test for each reason.\n- **Nina** reviews it next, starting with a double click on *Pay*, where a second charge would hide.\n\nNothing waits for you.'],
  [/menu page is slow on phones/, 'Iris', () =>
    'say Found it. The photos on the menu page were sent at full size to every phone. I now serve three sizes, and the ones further down load later.\n\n- `menu.html`: a size for each screen, for every photo\n- `styles.css`: space kept for each photo, so the page no longer jumps\n\nIt is on your test site. Shall I put it live?'],
  [/put it live, please/, 'Iris', () =>
    'say It is live. I opened the page at phone width afterwards and every photo loads.\n\nTheo adds the allergen list to the same page next, and knows about the new photo sizes.'],
  [/allergens next to each dish/, 'Theo', () => 'say Yes. I will add them to the menu data first, then Iris shows them on the page. Could you send the list as a spreadsheet or a photo?'],
];

export default function lines(text, who) {
  const task = /\bT-\d+\b/.exec(text)?.[0] ?? '';
  const hit = LINES.find(([re, name]) => (!name || name.toLowerCase() === who.toLowerCase()) && re.test(text));
  return hit ? hit[2](task) : null;
}
