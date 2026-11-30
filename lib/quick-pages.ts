import { spotSizes } from "./edition/space.ts";
import { FEATURES, fits, PRESET_SECTIONS, spotCount, type Layout, type Page, type Section, type Settings } from "./settings.ts";

// Quick setup (demo day guests, see app/customize/quick-setup.tsx): the reader taps the topics and extras they want,
// and these lay out their pages. The front page has Top Stories, the weather and the chosen extras that may go on the
// front page; everything else goes on page 2, in the first layout where each extra fits. When page 2 can't hold it all
// (a big puzzle needs a big spot), topics move up to the front page's rail, one at a time.

const preset = (title: string) => PRESET_SECTIONS.find((s) => s.title === title)!;
export const QUICK_TOPICS = ["Local News", "World", "Business", "Tech", "Science", "Sports", "Culture", "Opinion"].map(preset);
export const QUICK_EXTRAS = PRESET_SECTIONS.filter((s) => s.kind && s.kind !== "weather");
export const MOST_TOPICS = 3;
export const MOST_EXTRAS = 3;

// Page 2's layouts, fewest spots first. An empty spot is taken by the section next to it, so a layout may have more
// spots than sections.
const SECOND: Layout[] = ["threeColumns", "leadHalves", "leadColumns", "twoColumnsStacked", "featureRailStrip", "sixBoxes"];

export function quickPages(chosen: Section[], paperSize: Settings["paperSize"]): Page[] {
  const front = chosen.filter((s) => s.kind && FEATURES[s.kind].frontPage).slice(0, 2);
  const topics = chosen.filter((s) => !s.kind);
  for (let up = 0; up <= topics.length; up++) {
    const first = fill("leadRail", 0, [preset("Top Stories"), preset("Weather"), ...front, ...topics.slice(0, up)], paperSize);
    if (!first) break;
    const rest = chosen.filter((s) => !first.slots.includes(s));
    if (!rest.length) return [first];
    const second = SECOND.filter((layout) => spotCount(layout) >= rest.length)
      .map((layout) => fill(layout, 1, rest, paperSize))
      .find(Boolean);
    if (second) return [first, second];
  }
  throw new Error("Those don't fit on two pages. Choose fewer puzzles.");
}

// A page with the sections in it, or null if one doesn't fit. Extras go first, each in the smallest free spot where it
// fits, leaving the big spots to stories; stories then fill the spots left, in order.
function fill(layout: Layout, page: number, sections: Section[], paperSize: Settings["paperSize"]): Page | null {
  const count = spotCount(layout);
  const sizes = spotSizes(layout, page === 0, paperSize);
  const bySize = [...Array(count).keys()].sort((a, b) => area(sizes[a]) - area(sizes[b]));
  const slots: (Section | null)[] = Array(count).fill(null);
  const ordered = [...sections.filter((s) => s.kind), ...sections.filter((s) => !s.kind)];
  for (const section of ordered) {
    // Stories take the spots in the layout's own order, so the first one leads.
    const spots = section.kind ? bySize : [...Array(count).keys()];
    const free = spots.find((j) => !slots[j] && fits(section, page, sizes[j]));
    if (free === undefined) return null;
    slots[free] = section;
  }
  return { layout, slots };
}

const area = ({ width, height }: { width: number; height: number }) => width * height;
